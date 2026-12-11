import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin, getSessionUser } from "@/lib/auth";
import { normBBG } from "@/lib/bbg";
import { logAdminChanges, ENTITY } from "@/lib/adminLog";
import { regionOfCountry, type Region } from "@/lib/region";
import { fxLooksWrong } from "@/lib/fxRange";

export const dynamic = "force-dynamic";

// Admin Issues → Fichas: control de lo que subió la macro "Send Ficha", por ticker.
//   GET                → un resumen por ticker con su diagnóstico
//   DELETE ?ticker=X[&kind=bank] → borra TODO lo de ese ticker en la ficha de empresa (o de
//                      banco): statements, KPIs y comentarios (éstos sólo si no queda la otra)
// Sólo admin. El borrado queda en admin_change_log.
//
// Diagnóstico (lo que suele salir mal al subir):
//   error · el ticker no existe en empresas_industrias_v2 (mal escrito: la ficha no aparece
//           en Stock Selection ni se homologa con nada)
//   error · dos tickers que son la misma compañía ("ANDINAB CI" y "ANDINAB CI EQUITY")
//   aviso · formato distinto de "XXXX CI EQUITY"
//   aviso · faltan líneas que usan Stock Selection y Last Ficha
//   aviso · la ficha está atrasada respecto de la más nueva cargada

export type FichaKind = "company" | "bank";

export interface FichaAdminRow {
  ticker: string;
  kind: FichaKind;               // ficha de empresa (ficha_*) o de banco (bank_ficha_*)
  name: string | null;           // nombre en la maestra; null = no está
  region: Region;                // dónde se ve: Chile (country_risk CL) o Latam (el resto)
  status: "ok" | "warn" | "error";
  issues: string[];
  currency: string | null;
  fx: number | null;
  yearMin: number | null;
  yearMax: number | null;
  lastQuarter: string | null;    // "3Q26"
  ltm: string | null;            // "3Q26"
  statements: number;
  kpis: number;
  comments: number;
  updatedAt: string | null;      // ISO, última carga
}

// Líneas que leen Stock Selection (lib/ssFichaModel.ts) y los ratios de Last Ficha.
const CORE: Record<FichaKind, string[]> = {
  company: ["Revenues", "EBITDA", "EBIT", "Controlling Net Income", "Total Net Debt", "Controlling Equity"],
  bank:    ["Revenues", "Net Interest Income", "Controlling Net Income", "Gross loans", "Total deposits", "Tangible Equity"],
};
// Nombres fijos (no vienen del request).
const TABLES = {
  company: { st: Prisma.raw("ficha_statements"),      kp: Prisma.raw("ficha_kpis") },
  bank:    { st: Prisma.raw("bank_ficha_statements"), kp: Prisma.raw("bank_ficha_kpis") },
} as const;
const TICKER_RE = /^\S+ [A-Z]{2} EQUITY$/;

const qLabel = (i: number) => `${(i % 4) + 1}Q${String(Math.floor(i / 4)).slice(2)}`;

interface StRow {
  ticker: string; n: number; upd: Date | null; ymin: number | null; ymax: number | null;
  qmax: number | null; lmax: number | null; cur: string | null; fx: string | null; core: string[] | null;
}

export async function GET() {
  const deny = await requireAdmin();
  if (deny) return deny;
  try {
    const stQuery = (kind: FichaKind) => prisma.$queryRaw<StRow[]>`
        SELECT ticker,
               COUNT(*)::int                                                     AS n,
               MAX(updated_at)                                                   AS upd,
               MIN(year) FILTER (WHERE period_type = 'A')                        AS ymin,
               MAX(year) FILTER (WHERE period_type = 'A')                        AS ymax,
               MAX(year * 4 + quarter - 1) FILTER (WHERE period_type = 'Q')      AS qmax,
               MAX(year * 4 + quarter - 1) FILTER (WHERE period_type = 'L')      AS lmax,
               MAX(currency)                                                     AS cur,
               MAX(fx)::text                                                     AS fx,
               array_agg(DISTINCT line) FILTER (WHERE line IN (${Prisma.join(CORE[kind])})) AS core
        FROM ${TABLES[kind].st} GROUP BY ticker`;
    const kpQuery = (kind: FichaKind) => prisma.$queryRaw<{ ticker: string; n: number; upd: Date | null }[]>`
        SELECT ticker, COUNT(*)::int AS n, MAX(updated_at) AS upd FROM ${TABLES[kind].kp} GROUP BY ticker`;
    const [coSt, coKp, bkSt, bkKp, cm, emp] = await Promise.all([
      stQuery("company"), kpQuery("company"), stQuery("bank"), kpQuery("bank"),
      prisma.$queryRaw<{ ticker: string; n: number }[]>`
        SELECT ticker, COUNT(*)::int AS n FROM ficha_comments GROUP BY ticker`,
      prisma.empresasIndustriasV2.findMany({ select: { tickerBloomberg: true, nombreChile: true, nombreLatam: true, countryRisk: true } }),
    ]);

    const names = new Map<string, string>();
    const regions = new Map<string, Region>();
    for (const e of emp) {
      const k = normBBG(e.tickerBloomberg), nm = (e.nombreChile?.trim() || e.nombreLatam?.trim())?.replace(/-[AB]$/i, "");
      if (k && !names.has(k)) { names.set(k, nm || k); regions.set(k, regionOfCountry(e.countryRisk)); }
    }

    const cmBy = new Map(cm.map((r) => [r.ticker, r.n]));
    const data = {
      company: { st: new Map(coSt.map((r) => [r.ticker, r])), kp: new Map(coKp.map((r) => [r.ticker, r])) },
      bank:    { st: new Map(bkSt.map((r) => [r.ticker, r])), kp: new Map(bkKp.map((r) => [r.ticker, r])) },
    };
    const has = (kind: FichaKind, t: string) => data[kind].st.has(t) || data[kind].kp.has(t);
    // Una fila por (ficha, ticker). Comentarios sueltos (sin ficha de ningún tipo) van como empresa.
    const keys: { kind: FichaKind; ticker: string }[] = [
      ...[...new Set([...data.company.st.keys(), ...data.company.kp.keys()])].map((ticker) => ({ kind: "company" as const, ticker })),
      ...[...new Set([...data.bank.st.keys(), ...data.bank.kp.keys()])].map((ticker) => ({ kind: "bank" as const, ticker })),
      ...[...cmBy.keys()].filter((t) => !has("company", t) && !has("bank", t)).map((ticker) => ({ kind: "company" as const, ticker })),
    ];
    // "Atrasada" se mide dentro de su región: cada una tiene su propia temporada.
    const regionOf = (t: string): Region => regions.get(normBBG(t) ?? t) ?? "chile";
    const newestByRegion = new Map<Region, number>();
    for (const r of [...coSt, ...bkSt]) newestByRegion.set(regionOf(r.ticker), Math.max(newestByRegion.get(regionOf(r.ticker)) ?? -1, r.qmax ?? -1));

    // Misma compañía bajo dos tickers distintos (dentro del mismo tipo de ficha).
    const byNorm = new Map<string, string[]>();
    for (const { kind, ticker } of keys) {
      const k = `${kind}|${normBBG(ticker) ?? ticker}`;
      byNorm.set(k, [...(byNorm.get(k) ?? []), ticker]);
    }

    const rows: FichaAdminRow[] = keys.map(({ kind, ticker: t }) => {
      const s = data[kind].st.get(t), k = data[kind].kp.get(t);
      const norm = normBBG(t) ?? t;
      const name = names.get(norm) ?? null;
      const errors: string[] = [], warns: string[] = [];
      if (!name) errors.push("No está en empresas_industrias_v2: ¿ticker mal escrito?");
      const twins = (byNorm.get(`${kind}|${norm}`) ?? []).filter((x) => x !== t);
      if (twins.length) errors.push(`Misma compañía cargada también como ${twins.join(", ")}`);
      const other: FichaKind = kind === "bank" ? "company" : "bank";
      if (has(other, t)) errors.push(`También está cargada como ficha de ${other === "bank" ? "banco" : "empresa"}: borrá la que sobra`);
      if (!TICKER_RE.test(t)) warns.push('Formato distinto de "XXXX CI EQUITY"');
      if (!s) warns.push("Sólo tiene KPIs o comentarios, sin estados financieros");
      else {
        const missing = CORE[kind].filter((l) => !(s.core ?? []).includes(l));
        if (missing.length) warns.push(`Faltan líneas: ${missing.join(", ")}`);
        const newestQ = newestByRegion.get(regionOf(t)) ?? -1;
        if (s.qmax != null && s.qmax < newestQ) warns.push(`Atrasada: llega a ${qLabel(s.qmax)} y la más nueva de ${regionOf(t) === "latam" ? "Latam" : "Chile"} a ${qLabel(newestQ)}`);
        const fxN = s.fx == null ? null : Number(s.fx);
        if (fxLooksWrong(s.cur, fxN)) warns.push(`FX ${fxN ?? "vacío"} no parece ${s.cur} por USD: revisá la celda C6 de la hoja`);
      }
      const upd = [s?.upd, k?.upd].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
      return {
        ticker: t, kind, name,
        region: regions.get(norm) ?? "chile",
        status: errors.length ? "error" : warns.length ? "warn" : "ok",
        issues: [...errors, ...warns],
        currency: s?.cur ?? null,
        fx: s?.fx == null ? null : Number(s.fx),
        yearMin: s?.ymin ?? null, yearMax: s?.ymax ?? null,
        lastQuarter: s?.qmax == null ? null : qLabel(s.qmax),
        ltm: s?.lmax == null ? null : qLabel(s.lmax),
        statements: s?.n ?? 0, kpis: k?.n ?? 0,
        // Los comentarios son del ticker: se borran con la ficha sólo si no queda la del otro tipo.
        comments: has(other, t) ? 0 : cmBy.get(t) ?? 0,
        updatedAt: upd ? upd.toISOString() : null,
      };
    });
    const rank = { error: 0, warn: 1, ok: 2 } as const;
    rows.sort((a, b) => rank[a.status] - rank[b.status] || a.ticker.localeCompare(b.ticker) || a.kind.localeCompare(b.kind));
    return NextResponse.json({ rows });
  } catch (e) {
    console.error("[admin/fichas GET]", e);
    return NextResponse.json({ error: "Error interno del servidor", details: String(e) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const deny = await requireAdmin();
  if (deny) return deny;
  // Exacto, sin normalizar: es el valor tal como quedó guardado (la lista lo muestra así).
  const ticker = request.nextUrl.searchParams.get("ticker");
  if (!ticker) return NextResponse.json({ error: "Falta ?ticker=" }, { status: 400 });
  const kind: FichaKind = request.nextUrl.searchParams.get("kind") === "bank" ? "bank" : "company";
  try {
    // Los comentarios son del ticker (los comparten las dos fichas): se borran sólo si no
    // queda la ficha del otro tipo (ej. un banco subido por error como empresa).
    const otherLeft = kind === "bank"
      ? (await prisma.fichaStatement.count({ where: { ticker } })) + (await prisma.fichaKpi.count({ where: { ticker } }))
      : (await prisma.bankFichaStatement.count({ where: { ticker } })) + (await prisma.bankFichaKpi.count({ where: { ticker } }));
    const [st, kp, cm] = await prisma.$transaction([
      kind === "bank" ? prisma.bankFichaStatement.deleteMany({ where: { ticker } }) : prisma.fichaStatement.deleteMany({ where: { ticker } }),
      kind === "bank" ? prisma.bankFichaKpi.deleteMany({ where: { ticker } }) : prisma.fichaKpi.deleteMany({ where: { ticker } }),
      // Con la otra ficha viva, no borra comentarios (where imposible = 0 filas).
      prisma.fichaComment.deleteMany({ where: otherLeft > 0 ? { ticker, id: { in: [] } } : { ticker } }),
    ]);
    if (st.count + kp.count + cm.count === 0) {
      return NextResponse.json({ error: `No hay nada cargado con el ticker "${ticker}"` }, { status: 404 });
    }
    const user = await getSessionUser();
    await logAdminChanges([{
      entity: ENTITY.ficha, entityKey: ticker, field: kind === "bank" ? "ficha de banco completa" : "ficha completa", action: "delete",
      oldValue: `${st.count} líneas, ${kp.count} KPIs, ${cm.count} comentarios`, newValue: null,
    }], user?.email ?? null);
    return NextResponse.json({ statements: st.count, kpis: kp.count, comments: cm.count });
  } catch (e) {
    console.error("[admin/fichas DELETE]", e);
    return NextResponse.json({ error: "Error interno del servidor", details: String(e) }, { status: 500 });
  }
}
