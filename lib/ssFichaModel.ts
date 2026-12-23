// Fuentes nuevas de Stock Selection (Chile):
//   · Fundamentales trimestrales → ficha_statements (macro SubirFicha → POST /api/ficha/ingest)
//     y, para bancos, bank_ficha_statements (macro SubirFichaBanco, mismo endpoint con kind=bank)
//   · Proyecciones, payout, Rec y TP → model_headers/model_financials y bank_headers/bank_financials
//
// Reemplazan a stock_selection_v1 y a proyecciones_financieras (+ proyecciones_override), todas
// eliminadas. Sin ficha del período, los fundamentales quedan vacíos; sin modelo, las
// proyecciones. Lo informa en fundSource / projSource para que la vista lo pinte. Las acciones
// también salen sólo de la ficha.
//
// Todo se cruza por TICKER Bloomberg (normBBG), no por nombre: es lo que trae la ficha y el
// modelo, y evita la homologación por nombre de las tablas viejas.
import { prisma } from "@/lib/prisma";
import { normBBG } from "@/lib/bbg";
import { fxLooksWrong } from "@/lib/fxRange";
import { SS_SECTION, SS_LINES, SS_BANK_LINES } from "@/lib/fichaSs";

export const qKey = (fy: number, q: number) => fy * 10 + q;

/** Fundamentales de una compañía, tal como salen de la ficha. */
export interface Fund {
  currency: "CLP" | "USD";
  metrics: Map<string, Map<number, number>>;      // métrica → qKey → valor (serie TOTAL)
  sharesSeries: Map<string, Map<number, number>>; // "A" | "B" → qKey → acciones (millones)
  annual?: Map<string, Map<number, number>>;      // sólo ficha: métrica → año → valor del período "A"
  // Columnas "Acumulado" / "Acumulado n-1" de la ficha (period_type "Y"): métrica → qKey del
  // último trimestre que acumulan (el de n-1 con year − 1) → valor. Las usa el a/a acumulado.
  ytd?: Map<string, Map<number, number>>;
  ssBlock?: boolean;  // true = fundamentales del bloque "Stock Selection" de la ficha (lib/fichaSs)
  bank?: boolean;     // ficha de banco (bloque Stock Selection con SS_BANK_LINES)
}

const put = (mm: Map<string, Map<number, number>>, k: string, key: number, v: number) => {
  let m = mm.get(k);
  if (!m) { m = new Map(); mm.set(k, m); }
  m.set(key, v);
};

// Métrica de Stock Selection → línea de la hoja "Send Ficha". Verificado contra
// stock_selection_v1 con Andina (3Q24–1Q26):
//   · balance (debt/equity/minority_interest) y shares calzan exacto en todos los trimestres;
//   · resultados calzan exacto en 1Q y en el año, pero 2Q–4Q reparten distinto entre trimestres
//     (re-expresión por hiperinflación de Argentina). El LTM da igual: 1Q26 = 3.380.920 en ambas.
// La sección importa: "Minorities" existe en el Income Statement (resultado) y en el Balance
// Sheet (patrimonio); minority_interest es el de balance.
export const FICHA_LINES: { metric: string; section: string; line: string; series?: "A" | "B" }[] = [
  { metric: "revenue",           section: "Income Statement", line: "Revenues" },
  { metric: "ebitda",            section: "Income Statement", line: "EBITDA" },
  { metric: "ebit",              section: "Income Statement", line: "EBIT" },
  { metric: "utilidad",          section: "Income Statement", line: "Controlling Net Income" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn)" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn) A", series: "A" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn) B", series: "B" },
  { metric: "debt",              section: "Balance Sheet",    line: "Total Net Debt" },
  { metric: "equity",            section: "Balance Sheet",    line: "Controlling Equity" },
  { metric: "minority_interest", section: "Balance Sheet",    line: "Minorities" },
];

// Bloque "Stock Selection" de la ficha de empresas (lib/fichaSs): si está, reemplaza a las
// líneas de arriba en todo menos las acciones (ver loadFichaFunds).
const SS_FICHA_LINES: typeof FICHA_LINES = SS_LINES.map((l) => ({ metric: l.metric, section: SS_SECTION, line: l.line }));

// Ficha de BANCOS (bank_ficha_statements, macro SubirFichaBanco): sin EBITDA, EBIT ni deuda
// neta (un banco no tiene EV), y el patrimonio es el Tangible Equity de la hoja.
export const BANK_FICHA_LINES: typeof FICHA_LINES = [
  { metric: "revenue",           section: "Income Statement", line: "Revenues" },
  { metric: "utilidad",          section: "Income Statement", line: "Controlling Net Income" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn)" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn) A", series: "A" },
  { metric: "shares",            section: "Income Statement", line: "# Shares (mn) B", series: "B" },
  { metric: "equity",            section: "Balance Sheet",    line: "Tangible Equity" },
  { metric: "minority_interest", section: "Balance Sheet",    line: "Minorities" },
];
const SS_BANK_FICHA_LINES: typeof FICHA_LINES = SS_BANK_LINES.map((l) => ({ metric: l.metric, section: SS_SECTION, line: l.line }));

type FichaRow = { ticker: string; currency: string; periodType: string; year: number; quarter: number; section: string; line: string; value: unknown };

/**
 * Fundamentales de todas las fichas cargadas, por ticker normalizado ("ANDINAB CI"): las de
 * empresas (ficha_statements) y las de bancos (bank_ficha_statements). Si un ticker está en
 * las dos, gana la de banco.
 */
export async function loadFichaFunds(): Promise<Map<string, Fund>> {
  // Sin la columna LTM ("L"): Stock Selection arma su LTM sumando trimestres. Sí las
  // columnas Acumulado ("Y"), base del EBITDA / Utilidad a/a.
  const sel = { ticker: true, currency: true, periodType: true, year: true, quarter: true, section: true, line: true, value: true } as const;
  const whereOf = (lines: typeof FICHA_LINES) => ({ periodType: { in: ["A", "Q", "Y"] }, OR: lines.map(({ section, line }) => ({ section, line })) });
  const [co, coSs, bk, bkSs] = await Promise.all([
    prisma.fichaStatement.findMany({ where: whereOf(FICHA_LINES), select: sel }),
    prisma.fichaStatement.findMany({ where: whereOf(SS_FICHA_LINES), select: sel }),
    prisma.bankFichaStatement.findMany({ where: whereOf(BANK_FICHA_LINES), select: sel }),
    prisma.bankFichaStatement.findMany({ where: whereOf(SS_BANK_FICHA_LINES), select: sel }),
  ]);
  const out = withSsBlock(buildFunds(co, FICHA_LINES), buildFunds(coSs, SS_FICHA_LINES));
  const banks = withSsBlock(buildFunds(bk, BANK_FICHA_LINES), buildFunds(bkSs, SS_BANK_FICHA_LINES));
  for (const [k, f] of banks) out.set(k, { ...f, bank: true });
  return out;
}

// Ficha con bloque "Stock Selection": todo menos las acciones sale del bloque (si el bloque no
// trae una línea, esa métrica queda vacía: no se mezcla con la de los estados).
function withSsBlock(out: Map<string, Fund>, ss: Map<string, Fund>): Map<string, Fund> {
  for (const [k, f] of ss) {
    const base = out.get(k);
    const keepShares = <T,>(m: Map<string, T> | undefined) =>
      m?.has("shares") ? new Map([["shares", m.get("shares")!]]) : new Map<string, T>();
    const metrics = keepShares(base?.metrics), annual = keepShares(base?.annual), ytd = keepShares(base?.ytd);
    for (const [m, v] of f.metrics) metrics.set(m, v);
    for (const [m, v] of f.annual!) annual.set(m, v);
    for (const [m, v] of f.ytd!) ytd.set(m, v);
    out.set(k, { currency: base?.currency ?? f.currency, metrics, annual, ytd, sharesSeries: base?.sharesSeries ?? new Map(), ssBlock: true });
  }
  return out;
}

function buildFunds(rows: FichaRow[], lines: typeof FICHA_LINES): Map<string, Fund> {
  const byLine = new Map(lines.map((m) => [`${m.section}|${m.line}`, m]));
  const out = new Map<string, Fund>();
  for (const r of rows) {
    const k = normBBG(r.ticker);
    const m = byLine.get(`${r.section}|${r.line}`);
    if (!k || !m) continue;
    let f = out.get(k);
    if (!f) {
      f = { currency: r.currency === "USD" ? "USD" : "CLP", metrics: new Map(), sharesSeries: new Map(), annual: new Map(), ytd: new Map() };
      out.set(k, f);
    }
    const v = Number(r.value);
    if (r.periodType === "A") {
      if (!m.series) put(f.annual!, m.metric, r.year, v);
    } else if (r.periodType === "Y") {
      if (!m.series) put(f.ytd!, m.metric, qKey(r.year, r.quarter), v);
    } else {
      put(m.series ? f.sharesSeries : f.metrics, m.series ?? m.metric, qKey(r.year, r.quarter), v);
    }
  }
  return out;
}

/**
 * FX (CLP por USD) de las fichas de un trimestre: el TC por defecto de Stock Selection y de
 * Resumen de Resultados. Es el más repetido entre las fichas en CLP (empresas y bancos), un voto
 * por ficha, y no el de la última subida: una sola hoja con el FX mal puesto movería toda la
 * tabla. Empate → el subido más recientemente. null si ninguna ficha tiene ese trimestre.
 *
 * La macro estampa UN FX por subida en todos los períodos de la ficha: para un trimestre pasado
 * devuelve el FX vigente al subirla, no el de cierre de ese trimestre.
 */
export async function quarterFx(year: number, quarter: number): Promise<number | null> {
  const args = { by: ["ticker", "fx"] as ("ticker" | "fx")[], where: { currency: "CLP", periodType: "Q", year, quarter }, _max: { updatedAt: true as const } };
  const [co, bk] = await Promise.all([prisma.fichaStatement.groupBy(args), prisma.bankFichaStatement.groupBy(args)]);
  const votes = new Map<number, { n: number; last: number }>();
  for (const r of [...co, ...bk]) {
    const fx = Number(r.fx);
    if (fxLooksWrong("CLP", fx)) continue;
    const v = votes.get(fx) ?? { n: 0, last: 0 };
    votes.set(fx, { n: v.n + 1, last: Math.max(v.last, r._max.updatedAt?.getTime() ?? 0) });
  }
  return [...votes].sort(([, a], [, b]) => b.n - a.n || b.last - a.last)[0]?.[0] ?? null;
}

/** ¿Tiene fundamentales (no sólo acciones) en ese trimestre? */
export const hasPeriod = (f: Fund | undefined, key: number): boolean => {
  if (!f) return false;
  for (const [metric, mm] of f.metrics) if (metric !== "shares" && mm.has(key)) return true;
  return false;
};

// ── Modelos del analista ────────────────────────────────────────────────────────
export interface ModelYear {
  revenue: number | null; ebitda: number | null; ebit: number | null;
  utilidad: number | null; payout: number | null;
  dividend: number | null;   // dividendo del año (en los modelos suele venir NEGATIVO)
}
export interface ModelPick {
  kind: "company" | "bank";
  ticker: string;            // tal como está en el header
  updateDate: Date;
  recc: string | null;
  tp: number | null;
  currency: "CLP" | "USD" | null;
  unit: string | null;
  years: Map<number, ModelYear>; // en la escala del modelo: usar modelScale() antes de mostrar
}

const ccyOf = (raw: string | null): "CLP" | "USD" | null => {
  const m = raw?.trim().toUpperCase().match(/^(CLP|USD)/);
  return m ? (m[1] as "CLP" | "USD") : null;
};

/**
 * Último modelo (compañía o banco) de cada ticker, con los años pedidos.
 * Si un ticker tuviera modelo de compañía y de banco, gana el de fecha más reciente.
 */
export async function loadModelPicks(years: number[]): Promise<Map<string, ModelPick>> {
  const [mh, bh] = await Promise.all([
    prisma.modelHeader.findMany({ select: { ticker: true, updateDate: true, recc: true, tp: true, currency: true, unit: true } }),
    prisma.bankHeader.findMany({ select: { ticker: true, updateDate: true, recc: true, tp: true, currency: true, unit: true } }),
  ]);
  const latest = new Map<string, ModelPick>();
  const consider = (kind: ModelPick["kind"], h: (typeof mh)[number]) => {
    const k = normBBG(h.ticker);
    if (!k) return;
    const prev = latest.get(k);
    if (prev && prev.updateDate >= h.updateDate) return;
    latest.set(k, {
      kind, ticker: h.ticker, updateDate: h.updateDate, recc: h.recc?.trim() || null,
      tp: h.tp != null && h.tp > 0 ? h.tp : null, currency: ccyOf(h.currency), unit: h.unit, years: new Map(),
    });
  };
  for (const h of mh) consider("company", h);
  for (const h of bh) consider("bank", h);

  const picks = [...latest.values()];
  const keyOf = (ticker: string, d: Date) => `${ticker}|${d.toISOString().slice(0, 10)}`;
  const byKey = new Map(picks.map((p) => [keyOf(p.ticker, p.updateDate), p]));
  const where = (kind: ModelPick["kind"]) => ({
    year: { in: years },
    OR: picks.filter((p) => p.kind === kind).map((p) => ({ ticker: p.ticker, updateDate: p.updateDate })),
  });
  const [mf, bf] = await Promise.all([
    picks.some((p) => p.kind === "company")
      ? prisma.modelFinancials.findMany({ where: where("company"), select: { ticker: true, updateDate: true, year: true, revenue: true, ebitda: true, ebit: true, netIncome: true, payout: true, dividend: true } })
      : [],
    picks.some((p) => p.kind === "bank")
      ? prisma.bankFinancials.findMany({ where: where("bank"), select: { ticker: true, updateDate: true, year: true, revenue: true, controllingNetIncome: true, payout: true, dividend: true } })
      : [],
  ]);
  for (const r of mf) {
    byKey.get(keyOf(r.ticker, r.updateDate))?.years.set(r.year, {
      revenue: r.revenue, ebitda: r.ebitda, ebit: r.ebit, utilidad: r.netIncome, payout: r.payout, dividend: r.dividend,
    });
  }
  // Bancos: sin EBITDA ni EBIT; la utilidad es la controladora.
  for (const r of bf) {
    byKey.get(keyOf(r.ticker, r.updateDate))?.years.set(r.year, {
      revenue: r.revenue, ebitda: null, ebit: null, utilidad: r.controllingNetIncome, payout: r.payout, dividend: r.dividend,
    });
  }
  return latest;
}

/**
 * Factor que lleva los montos del modelo a MILLONES (la escala de la ficha y de la vista).
 *
 * La etiqueta `unit` del header no es confiable: Entel dice "000 mn" y viene en millones, LTM
 * dice "000 mn" en USD y también viene en millones; Andina dice "bn" y sí viene en miles de
 * millones. Por eso se mide: el año reportado del modelo contra el mismo año reportado de la
 * compañía (ficha), y el cociente se aproxima a ×1 o ×1000. Sólo con la
 * MISMA moneda — CLP/USD ≈ 970 se confundiría con ×1000 — y sólo si el cociente cae cerca
 * (±40%). Si no hay con qué medir, la etiqueta:
 * "bn"/"000 mn" en CLP → ×1000; todo lo demás → ×1.
 */
export function modelScale(
  pick: ModelPick,
  reportedYear: number,
  reported: { revenue: number | null; ebitda: number | null; utilidad: number | null } | null,
  reportedCcy: "CLP" | "USD" | null,
): number {
  const my = pick.years.get(reportedYear);
  if (my && reported && pick.currency && pick.currency === reportedCcy) {
    for (const f of ["ebitda", "utilidad", "revenue"] as const) {
      const a = reported[f], b = my[f];
      if (a == null || b == null || a === 0 || b === 0 || Math.sign(a) !== Math.sign(b)) continue;
      const lg = Math.log10(a / b);
      const e = Math.round(lg);
      // Sólo ×1 o ×1000 son escalas reales de una planilla; otro exponente es un modelo con
      // números rotos (Cristales daba ×10) y no debe "corregirse" midiendo.
      if (Math.abs(lg - e) <= 0.15 && (e === 0 || e === 3)) return 10 ** e;
    }
  }
  return pick.currency === "CLP" && /bn|000/i.test(pick.unit ?? "") ? 1000 : 1;
}

/** Recomendación del modelo en el idioma de la vista. */
export function recLabel(recc: string | null): string | null {
  if (!recc) return null;
  const k = recc.trim().toLowerCase();
  return k === "buy" ? "Comprar" : k === "hold" ? "Mantener" : k === "sell" ? "Vender" : recc.trim();
}
