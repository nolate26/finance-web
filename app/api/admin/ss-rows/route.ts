import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin, getSessionUser } from "@/lib/auth";
import { logAdminChanges, ENTITY } from "@/lib/adminLog";
import { normBBG } from "@/lib/bbg";
import { norm, cleanBBG, candidateRows, NAME_OVERRIDES, SERIES_NAMES, EXTRA_TICKERS } from "@/lib/ssHomologacion";
import { loadSsUniverse, addToSsOrden, SECCION_NUEVAS } from "@/lib/ssUniverse";
import { regionOfCountry } from "@/lib/region";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Filas de Stock Selection: qué compañías hay, cuáles se ven, y por qué las que no se ven
// no se ven. Reproduce la resolución de la vista con las MISMAS reglas (lib/ssHomologacion,
// lib/ssUniverse) para que el diagnóstico no mienta.
//
// Existe porque el modo de falla de esta vista es silencioso: si un nombre del universo no
// homologa contra empresas_industrias_v2, el loop hace `continue` y la compañía desaparece
// sin ningún aviso.

export type RowStatus = "ok" | "sin-homologacion" | "oculta" | "sin-retornos" | "sembrada";

export interface SsRowSeries {
  label: string;
  bbg: string | null;
  hasReturnRow: boolean;  // hay fila en ticker_return_snapshot para ese BBG
  hasAnyReturn: boolean;  // ...y trae al menos un retorno no nulo
  retAsOf: string | null;
}

export interface SsRowStatus {
  company: string;          // nombre tal cual en el universo (stock_selection_orden.label)
  key: string;              // normalizado (llave de ocultamiento)
  status: RowStatus;
  visible: boolean;         // ¿la vista la está mostrando?
  hidden: boolean;          // ¿ocultada a mano?
  hiddenReason: string | null;
  empresaId: number | null; // fila de empresas_industrias_v2 que resolvió (para editarla)
  tickerBBG: string | null;
  yahooTicker: string | null;
  industria: string | null;
  dual: boolean;
  series: SsRowSeries[];    // una entrada por serie que la vista dibuja
  /** Sección del orden (stock_selection_orden). null = sembrada: fuera del orden. */
  seccion: string | null;
  /** Existe sólo por su homologación + overrides, sin estar en el orden. */
  seeded: boolean;
  /** Ficha que la vista usa (ticker + último período) o null. */
  ficha: { ticker: string; lastPeriod: string; sharesAB: boolean } | null;
  /** Ticker del último modelo del analista que la vista usa, o null. */
  modelTicker: string | null;
  /** Diagnóstico en castellano: qué está raro y cómo se arregla. */
  issues: SsRowIssue[];
}

export interface SsRowIssue { level: "error" | "warn" | "info"; text: string }

/** Ficha cargada cuyo ticker no lo reclama ninguna compañía del orden: la vista la ignora. */
export interface FichaHuerfana {
  ticker: string;
  nombre: string | null;     // nombre en la maestra (nombre_chile o nombre_latam)
  lastPeriod: string;
  rows: number;
}

// ── GET — estado de todas las filas ─────────────────────────────────────────────
export async function GET() {
  const deny = await requireAdmin();
  if (deny) return deny;

  try {
    const [universe, empresas, hiddenRows, snapRows, fichaAgg, fichaAB, modelRows] = await Promise.all([
      // stock_selection_orden + sembradas por overrides, igual que la vista.
      loadSsUniverse(),
      prisma.empresasIndustriasV2.findMany({
        select: { id: true, nombreLatam: true, nombreChile: true, tickerBloomberg: true, yahooFinanceTicker: true, industriaChile: true, countryRisk: true },
      }),
      // Resilientes: si falta `prisma db push` el panel igual carga, sin visibilidad ni retornos.
      prisma.stockSelectionHidden.findMany().catch(() => []),
      prisma.tickerReturnSnapshot.findMany({
        select: { tickerBBG: true, asOf: true, retMonth: true, retYtd: true, retYear: true, ret3y: true, ret5y: true },
      }).catch(() => []),
      // Fichas: último cierre por ticker, y quién trae acciones por serie.
      prisma.fichaStatement.groupBy({
        by: ["ticker"], _max: { periodEnd: true }, _count: { _all: true },
      }).catch(() => []),
      prisma.fichaStatement.findMany({
        where: { line: { in: ["# Shares (mn) A", "# Shares (mn) B"] } }, distinct: ["ticker"], select: { ticker: true },
      }).catch(() => []),
      prisma.modelHeader.groupBy({ by: ["ticker"], _max: { updateDate: true } }).catch(() => []),
    ]);

    type Emp = (typeof empresas)[number];
    const byName = new Map<string, Emp[]>();
    const add = (k: string | null, row: Emp) => {
      const n = norm(k); if (!n) return;
      if (!byName.has(n)) byName.set(n, []);
      const arr = byName.get(n)!; if (!arr.includes(row)) arr.push(row);
    };
    for (const e of empresas) { if (!norm(e.nombreLatam)) continue; add(e.nombreLatam, e); add(e.nombreChile, e); }

    // Mismo criterio que la vista: override primero, después desempate por ticker Yahoo .SN.
    const resolve = (company: string): Emp | null => {
      const rows = candidateRows(byName, norm(company));
      if (!rows || !rows.length) return null;
      const scored = rows.map((r) => ({ r, score: r.yahooFinanceTicker ? (/\.SN$/i.test(r.yahooFinanceTicker) ? 2 : 1) : 0 }));
      scored.sort((a, b) => b.score - a.score);
      return scored[0].r;
    };
    const empByName = (k: string): Emp | null => byName.get(norm(k))?.[0] ?? null;

    // Fichas y modelos por ticker normalizado.
    const fichaMap = new Map<string, { ticker: string; lastPeriod: string; rows: number }>();
    for (const f of fichaAgg) {
      const k = normBBG(f.ticker); if (!k) continue;
      fichaMap.set(k, { ticker: f.ticker, lastPeriod: f._max.periodEnd?.toISOString().slice(0, 10) ?? "—", rows: f._count._all });
    }
    const fichaConAB = new Set(fichaAB.map((f) => normBBG(f.ticker)).filter(Boolean) as string[]);
    // ticker del modelo → fecha de su última versión (para elegir el más reciente, como la vista).
    const modelDate = new Map<string, number>();
    for (const m of modelRows) {
      const k = normBBG(m.ticker), d = m._max.updateDate?.getTime() ?? 0;
      if (k && d >= (modelDate.get(k) ?? -1)) modelDate.set(k, d);
    }
    const claimed = new Set<string>(); // tickers de ficha/modelo que alguna compañía del orden usa

    const hiddenMap = new Map(hiddenRows.map((h) => [h.company, h]));
    const snapMap = new Map<string, (typeof snapRows)[number]>();
    for (const s of snapRows) { const k = normBBG(s.tickerBBG); if (k) snapMap.set(k, s); }
    const retInfo = (bbg: string | null): Omit<SsRowSeries, "label" | "bbg"> => {
      const s = bbg ? snapMap.get(normBBG(bbg) ?? "") : null;
      if (!s) return { hasReturnRow: false, hasAnyReturn: false, retAsOf: null };
      const anyRet = [s.retMonth, s.retYtd, s.retYear, s.ret3y, s.ret5y].some((v) => v != null);
      return { hasReturnRow: true, hasAnyReturn: anyRet, retAsOf: s.asOf.toISOString().slice(0, 10) };
    };

    const out: SsRowStatus[] = universe.map((g) => {
      const key = g.key;
      const emp = resolve(g.company);
      const hid = hiddenMap.get(key) ?? null;
      const sn = SERIES_NAMES[key];

      const rowA = sn ? empByName(sn.A) : null, rowB = sn ? empByName(sn.B) : null;
      const dual = !!sn && !!rowA && !!rowB; // misma regla que la vista
      const series: SsRowSeries[] = [];
      if (dual && emp) {
        for (const [lab, row] of [["A", rowA], ["B", rowB]] as const) {
          const bbg = cleanBBG(row?.tickerBloomberg);
          series.push({ label: lab, bbg, ...retInfo(bbg) });
        }
      }
      const mainBbg = cleanBBG(emp?.tickerBloomberg);
      series.push({ label: dual ? "consolidada" : "TOTAL", bbg: mainBbg, ...retInfo(mainBbg) });

      // Tickers con los que la vista busca ficha y modelo (compañía + cada serie + EXTRA_TICKERS), en su orden.
      const cands = [...new Set([emp?.tickerBloomberg, rowA?.tickerBloomberg, rowB?.tickerBloomberg, ...(EXTRA_TICKERS[key] ?? [])]
        .map((t) => normBBG(t)).filter((t): t is string => !!t))];
      for (const t of cands) claimed.add(t);
      const fichaT = cands.find((t) => fichaMap.has(t)) ?? null;
      const fichaInfo = fichaT ? fichaMap.get(fichaT)! : null;
      const modelT = cands
        .filter((t) => modelDate.has(t))
        .reduce<string | null>((best, t) => (best == null || modelDate.get(t)! > modelDate.get(best)! ? t : best), null);

      // ── Diagnóstico ──
      const issues: SsRowIssue[] = [];
      if (!emp) {
        issues.push({ level: "error", text: `"${g.company}" no calza con ningún nombre_latam / nombre_chile de la maestra. Creala en Database Tables con ese nombre, o corregí el nombre en Orden y secciones.` });
      } else {
        // Nombre ambiguo: calza con varias filas de tickers distintos y no hay override que decida.
        const direct = byName.get(key) ?? [];
        const distintos = [...new Set(direct.map((r) => cleanBBG(r.tickerBloomberg)).filter(Boolean))];
        if (distintos.length > 1 && !NAME_OVERRIDES[key]) {
          issues.push({ level: "warn", text: `Nombre ambiguo: "${g.company}" calza con ${distintos.length} tickers (${distintos.join(", ")}). Se eligió ${mainBbg}. Si no es el correcto, hay que fijarlo en NAME_OVERRIDES (lib/ssHomologacion).` });
        }
        if (sn && !dual) {
          issues.push({ level: "error", text: `Es de doble serie, pero falta la fila de la serie ${!rowA ? `A ("${sn.A}")` : `B ("${sn.B}")`} en la maestra (nombre_chile). Se muestra como una sola fila.` });
        }
        if (!fichaInfo) {
          issues.push({ level: "warn", text: `Sin ficha: no hay fundamentales ni acciones → M.Cap y múltiplos vacíos. Se busca por ${cands.join(" / ") || "—"}.` });
        } else if (dual && !fichaConAB.has(fichaT!)) {
          issues.push({ level: "warn", text: `La ficha (${fichaInfo.ticker}) no trae "# Shares (mn) A/B": las series se ven pero sin M.Cap. Cargalas en la ficha o como override sharesA/sharesB.` });
        }
        if (!modelT) {
          issues.push({ level: "info", text: "Sin modelo del analista: 2026E/2027E vacíos; Rec/TP desde el historial de recomendaciones." });
        }
      }
      if (hid) issues.push({ level: "info", text: `Oculta a mano${hid.reason ? `: ${hid.reason}` : ""}.` });
      if (g.seeded) issues.push({ level: "info", text: "Fuera del orden: aparece sólo en los trimestres donde tiene valores manuales. Sumala al orden para que quede fija." });

      const visible = !!emp && !hid;
      // Orden del estado = orden en que conviene arreglarlo: sin homologación no se ve
      // nada; oculta es una decisión ya tomada; sembrada es un alta a la espera de su
      // primera carga; sin retornos es sólo una celda vacía.
      const status: RowStatus = !emp ? "sin-homologacion"
        : hid ? "oculta"
        : g.seeded ? "sembrada"
        : series.some((s) => !s.hasAnyReturn) ? "sin-retornos"
        : "ok";

      return {
        company: g.company, key, status, visible,
        hidden: !!hid, hiddenReason: hid?.reason ?? null,
        empresaId: emp?.id ?? null,
        tickerBBG: mainBbg,
        yahooTicker: emp?.yahooFinanceTicker ?? null,
        industria: emp?.industriaChile ?? null,
        dual,
        series,
        seccion: g.seccion,
        seeded: g.seeded,
        ficha: fichaInfo ? { ticker: fichaInfo.ticker, lastPeriod: fichaInfo.lastPeriod, sharesAB: fichaConAB.has(fichaT!) } : null,
        modelTicker: modelT,
        issues,
      };
    });
    out.sort((a, b) => a.company.localeCompare(b.company));

    // Fichas cargadas que ninguna compañía del orden usa: la vista las ignora. Se listan para
    // sumarlas al orden (si se quieren ver) o borrarlas (pestaña Fichas).
    const nombreDe = new Map<string, string>();
    for (const e of empresas) {
      const t = normBBG(e.tickerBloomberg), nm = e.nombreChile?.trim() || e.nombreLatam?.trim();
      if (t && nm && !nombreDe.has(t)) nombreDe.set(t, nm);
    }
    // Sólo las chilenas: una ficha de Latam (country_risk ≠ CL) no es un hueco, va sola a /latam.
    const latamTickers = new Set(empresas.filter((e) => regionOfCountry(e.countryRisk) === "latam").map((e) => normBBG(e.tickerBloomberg)));
    const fichasHuerfanas: FichaHuerfana[] = [...fichaMap.entries()]
      .filter(([k]) => !claimed.has(k) && !latamTickers.has(k))
      .map(([k, f]) => ({ ticker: f.ticker, nombre: nombreDe.get(k) ?? null, lastPeriod: f.lastPeriod, rows: f.rows }))
      .sort((a, b) => a.ticker.localeCompare(b.ticker));

    // El otro lado del hueco: tickers del snapshot que ninguna fila de la vista consume.
    const wanted = new Set<string>();
    for (const r of out) for (const s of r.series) { const k = normBBG(s.bbg); if (k) wanted.add(k); }
    const unusedReturns = [...snapMap.keys()].filter((k) => !wanted.has(k)).sort();

    return NextResponse.json({
      rows: out,
      counts: {
        total: out.length,
        ok: out.filter((r) => r.status === "ok").length,
        sinHomologacion: out.filter((r) => r.status === "sin-homologacion").length,
        ocultas: out.filter((r) => r.status === "oculta").length,
        sinRetornos: out.filter((r) => r.status === "sin-retornos").length,
        sembradas: out.filter((r) => r.status === "sembrada").length,
        conProblemas: out.filter((r) => r.issues.some((i) => i.level !== "info")).length,
      },
      fichasHuerfanas,
      snapshotRows: snapRows.length,
      unusedReturns,
    });
  } catch (err) {
    console.error("[admin/ss-rows GET]", err);
    return NextResponse.json({ error: "No se pudo cargar el estado de las filas" }, { status: 500 });
  }
}

// ── POST — sumar una compañía a la vista ────────────────────────────────────────
// La agrega al final de stock_selection_orden (sección "Otros"), que es lo que define el
// universo. Desde ahí se reubica en Orden y secciones. No crea la empresa: tiene que existir
// en empresas_industrias_v2 con ese nombre para que la vista la resuelva.
interface PostBody { company?: string }

export async function POST(request: NextRequest) {
  const deny = await requireAdmin();
  if (deny) return deny;
  const user = await getSessionUser();

  let body: PostBody;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }

  const label = typeof body.company === "string" ? body.company.trim() : "";
  if (!norm(label)) return NextResponse.json({ error: "Falta la compañía" }, { status: 400 });
  if (label.length > 120) return NextResponse.json({ error: "Nombre demasiado largo" }, { status: 400 });

  try {
    const res = await addToSsOrden(label, user?.email ?? null);
    if (res === "seed") {
      return NextResponse.json({ error: "El orden todavía es la semilla del código: guardalo una vez desde Orden y secciones y volvé a intentar." }, { status: 409 });
    }
    if (res === "added") {
      await logAdminChanges(
        [{ entity: "stock_selection_orden", entityKey: norm(label), label, field: "universo", oldValue: null, newValue: SECCION_NUEVAS, action: "create" }],
        user?.email ?? null,
      );
    }
    return NextResponse.json({ ok: true, company: label, added: res === "added" });
  } catch (e) {
    console.error("[admin/ss-rows POST]", e);
    return NextResponse.json({ error: "No se pudo sumar la compañía" }, { status: 500 });
  }
}

// ── PUT — ocultar / mostrar una fila ────────────────────────────────────────────
// Ocultar NO borra nada: es una marca en stock_selection_hidden que la vista consulta.
// Para sacar una compañía de la tabla hay que borrar sus fundamentales, que no se hace
// desde acá.
interface PutBody { company?: string; hidden?: boolean; reason?: string | null }

export async function PUT(request: NextRequest) {
  const deny = await requireAdmin();
  if (deny) return deny;
  const user = await getSessionUser();

  let body: PutBody;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }

  const label = typeof body.company === "string" ? body.company.trim() : "";
  const key = norm(label);
  if (!key) return NextResponse.json({ error: "Falta la compañía" }, { status: 400 });
  if (key.length > 120) return NextResponse.json({ error: "Nombre demasiado largo" }, { status: 400 });
  if (typeof body.hidden !== "boolean") return NextResponse.json({ error: "Falta `hidden` (true/false)" }, { status: 400 });
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) || null : null;

  try {
    if (body.hidden) {
      await prisma.stockSelectionHidden.upsert({
        where: { company: key },
        create: { company: key, label, reason, hiddenBy: user?.email ?? null },
        update: { reason, hiddenBy: user?.email ?? null },
      });
    } else {
      await prisma.stockSelectionHidden.deleteMany({ where: { company: key } });
    }
    await logAdminChanges(
      [{
        entity: ENTITY.ssHidden, entityKey: key, label, field: "visibilidad",
        oldValue: body.hidden ? "visible" : "oculta",
        newValue: body.hidden ? "oculta" : "visible",
        context: reason,
      }],
      user?.email ?? null,
    );
    return NextResponse.json({ ok: true, company: key, hidden: body.hidden });
  } catch (e) {
    console.error("[admin/ss-rows PUT]", e);
    return NextResponse.json({ error: "No se pudo cambiar la visibilidad" }, { status: 500 });
  }
}
