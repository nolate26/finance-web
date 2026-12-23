import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizeTicker } from "@/lib/issuer";
import { normBBG } from "@/lib/bbg";
import { parseRegion, loadMaestraByTicker, showsIn } from "@/lib/region";
import { isBlankKpi, kpiFmt, kpiIndent, kpiLabel } from "@/lib/fichaKpi";
import { SS_SECTION, ssLinesOf, SS_STOCK_LINES } from "@/lib/fichaSs";

export const dynamic = "force-dynamic";

// Chile → Last Ficha: resumen de resultados de UNA compañía a partir de lo que subió la macro
// "Send Ficha" (ficha_statements + ficha_kpis), con los comentarios de los analistas.
//
//   GET /api/chile/last-ficha[?region=latam]        → compañías con ficha (para el selector),
//                                                    de Chile (default) o de Latam
//   GET /api/chile/last-ficha?ticker=X[&fy=&q=]     → la ficha, con trimestre base fy/q
//                                                    (por defecto el último cargado)
//   … &kind=bank                                     → ficha de BANCO (bank_ficha_statements /
//                                                    bank_ficha_kpis, plantilla BANK_TEMPLATE).
//                                                    La lista trae empresas y bancos con su `kind`.
//
// Columnas: todos los años ("A") + el LTM de la hoja ("L", uno por compañía) + "Acumulado n-1"
// y "Acumulado" ("Y", un par por compañía) + los últimos 5 trimestres terminando en el base,
// y para el base la Var% YoY y QoQ.
//
// Moneda: una ficha en CLP se muestra en USD dividiendo los montos por el FX de la última
// subida (CLP mn ÷ FX = USD mn). Ratios, KPIs y "Otros datos" (salvo Market Cap) quedan como
// vienen. ?ccy=local la devuelve sin convertir.
//
// Filas: la misma plantilla que la hoja "Send Ficha" (TEMPLATE). Las líneas subidas se ubican
// por nombre; los ratios (márgenes, Net Debt/EBITDA, ROE, ROIC…) se calculan acá a partir de
// esas líneas. Lo que se subió y no está en la plantilla va al final, en "Otros datos".

export type LastFichaKind = "company" | "bank";

export interface LastFichaCompany {
  ticker: string;
  kind: LastFichaKind;
  name: string | null;
  lastLabel: string | null; // "3Q26"
  updatedAt: string;        // última carga de la ficha (ISO)
}

// num = montos (enteros, negativos entre paréntesis) · dec = KPIs y precios (1 decimal bajo
// 1.000) · pct = ratio en decimal (0,147 = 14,7%) · x = múltiplo (1.5x)
export type LastFichaFmt = "num" | "dec" | "pct" | "x";

export interface LastFichaRow {
  // Clave del comentario: (source, section, line). section es la sección de origen de la
  // línea, que en "Otros datos" no coincide con la sección donde se muestra.
  source: "statement" | "kpi";
  section: string;
  line: string;
  label?: string;                // lo que se muestra si difiere de `line` (KPIs: sin los "(_)")
  kind: "value" | "blank";       // blank = fila separadora vacía (plantilla o "(blank)" en KPIs)
  fmt: LastFichaFmt;
  computed: boolean;             // calculada acá, no viene de la hoja
  indent?: boolean;              // sub-línea (COGS, SG&A…): sangría + fondo celeste
  level?: number;                // niveles de sangría (KPIs: 1 + cantidad de "(_)"); sin él, indent = 1
  bold?: boolean;
  borderTop?: boolean;           // subtotal: raya arriba
  borderBottom?: boolean;
  band?: boolean;                // CFO / CFI / CFF: banda celeste
  annual: (number | null)[];     // alineado con `years`
  ltm: number | null;            // columna LTM de la hoja (ver ltmLabel)
  ytdPrev: number | null;        // "Acumulado n-1" (ver ytd.prev)
  ytd: number | null;            // "Acumulado" (ver ytd.cur)
  quarterly: (number | null)[];  // alineado con `quarters`
  // Variación del trimestre base. Montos: cur/prev − 1. Ratios y múltiplos: diferencia
  // (cur − prev). null = falta un dato; "NM" = base 0 o cambio de signo.
  yoy: number | "NM" | null;
  qoq: number | "NM" | null;
}

export interface LastFichaSection {
  source: "statement" | "kpi";
  section: string;               // nombre de la sección (KPIs: el subtítulo del bloque)
  title: string;                 // lo que dice la barra oscura
  rows: LastFichaRow[];
}

export interface LastFichaComment {
  source: "statement" | "kpi";
  section: string;
  line: string;
  target: string;            // "line" | "yoy" | "qoq" | "ltm" | "A2025" | "Q2026-3"
  comment: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface LastFichaPayload {
  ticker: string;
  kind: LastFichaKind;
  name: string | null;
  currency: string;              // moneda en que vienen los montos (USD si se convirtió)
  reportedCurrency: string;      // moneda de la hoja
  converted: boolean;            // CLP → USD con `fx`
  fx: number | null;             // FX de la última subida
  updatedAt: string;
  periods: { fy: number; q: number; label: string }[]; // trimestres disponibles (desc), selector del base
  base: { fy: number; q: number; label: string };
  years: number[];                                      // asc
  ltmLabel: string | null;                              // trimestre al que llega el LTM ("3Q26"); null = sin LTM
  ytd: { prev: string; cur: string } | null;            // acumulados: { prev: "9M 2025", cur: "9M 2026" }; null = sin columnas
  quarters: { fy: number; q: number; label: string }[]; // los 5 mostrados (asc)
  yoyLabel: string;                                     // "3Q26 vs 3Q25"
  qoqLabel: string;                                     // "3Q26 vs 2Q26"
  sections: LastFichaSection[];
  comments: LastFichaComment[];
}

const IS = "Income Statement", BS = "Balance Sheet", CF = "Cash Flow";
const N_QUARTERS = 5;

const qLabel = (fy: number, q: number) => `${q}Q${String(fy).slice(2)}`;
const qIdx = (fy: number, q: number) => fy * 4 + (q - 1);

// Ratios de "Otros datos" (líneas de los estados fuera de la plantilla): por el nombre.
// Palabras completas: "Corporate" contiene "rate". Los KPIs NO usan esto: sólo "%" (lib/fichaKpi).
const PCT_RE = /\b(margin|margen|rate|tasa|growth|crecimiento|yoy|qoq|payout|roe|roic)\b|%/i;

// ── Columnas y acceso a valores ─────────────────────────────────────────────────
type Col = { t: "A"; y: number } | { t: "L" } | { t: "Y"; y: number } | { t: "Q"; i: number };
type Num = number | null;

const div = (a: Num, b: Num): Num => (a == null || b == null || b === 0 ? null : a / b);
const abs = (a: Num): Num => (a == null ? null : Math.abs(a));

interface Ctx {
  /** Valor tal como se subió en la columna (sin cálculos). */
  raw: (sec: string, line: string, c: Col) => Num;
  /** Flujo de 12 meses que termina en la columna: año, LTM, o suma de 4 trimestres. */
  flow12: (line: string, c: Col, sec?: string) => Num;
  /** Saldo de balance un año antes de la columna (denominador de ROE / ROIC). */
  prevStock: (line: string, c: Col) => Num;
  /** Saldo promedio: (cierre de la columna + cierre un año antes) / 2. */
  avgStock: (line: string, c: Col) => Num;
  /** La misma columna un año antes (para flujos: 2025 → 2024, 3Q26 → 3Q25, LTM → LTM previo). */
  yearBefore: (c: Col) => Col | null;
}

// ── Plantilla (= hoja "Send Ficha") ────────────────────────────────────────────
type Style = Pick<LastFichaRow, "indent" | "bold" | "borderTop" | "borderBottom" | "band">;
type TRow =
  | ({ k: "line"; line: string; from?: string; fmt?: LastFichaFmt } & Style) // from = otra sección (PP&E del balance)
  | ({ k: "calc"; line: string; fmt: "pct" | "x"; f: (ctx: Ctx, c: Col) => Num } & Style)
  | { k: "blank" };

const margin = (num: string, absolute = false) => (x: Ctx, c: Col) => {
  const n = x.raw(IS, num, c);
  return div(absolute ? abs(n) : n, x.raw(IS, "Revenues", c));
};

const TEMPLATE: Record<string, TRow[]> = {
  [IS]: [
    { k: "line", line: "Revenues" },
    { k: "line", line: "Operating Expenses" },
    { k: "line", line: "COGS", indent: true },
    { k: "line", line: "SG&A", indent: true },
    { k: "line", line: "EBIT", bold: true },
    { k: "line", line: "D&A" },
    { k: "line", line: "PP&E", from: BS, indent: true },
    { k: "line", line: "EBITDA", bold: true, borderTop: true },
    { k: "line", line: "Financial Income" },
    { k: "line", line: "Financial Expenses" },
    { k: "line", line: "Equity Income" },
    { k: "line", line: "Other Income / Expenses" },
    { k: "line", line: "FX Gain / Loss" },
    { k: "line", line: "Monetary Correction" },
    { k: "line", line: "EBT", bold: true, borderTop: true },
    { k: "line", line: "Tax" },
    { k: "line", line: "Minorities" },
    { k: "line", line: "Ectraordinary items / Disc. Oper" },
    { k: "line", line: "Controlling Net Income", bold: true, borderTop: true, borderBottom: true },
    // Margen bruto = (Revenues + COGS) / Revenues, con COGS en negativo como en la hoja.
    { k: "calc", line: "Gross Margin", fmt: "pct", f: (x, c) => {
      const rev = x.raw(IS, "Revenues", c), cogs = abs(x.raw(IS, "COGS", c));
      return rev == null || cogs == null ? null : div(rev - cogs, rev);
    } },
    { k: "calc", line: "SG&A / Revenues", fmt: "pct", f: margin("SG&A", true) },
    { k: "calc", line: "EBIT Margin", fmt: "pct", f: margin("EBIT") },
    { k: "calc", line: "D&A / Revenues", fmt: "pct", f: margin("D&A", true) },
    { k: "calc", line: "EBITDA Margin", fmt: "pct", f: margin("EBITDA") },
    { k: "calc", line: "Net Margin", fmt: "pct", f: margin("Controlling Net Income") },
  ],
  [BS]: [
    { k: "line", line: "Cash & Equivalents" },
    { k: "line", line: "Derivatives" },
    { k: "line", line: "Financial Debt" },
    { k: "line", line: "Leases" },
    { k: "line", line: "Total Net Debt", bold: true, borderTop: true },
    { k: "blank" },
    // Deuda neta del cierre sobre EBITDA de 12 meses (en un trimestre: suma de los últimos 4).
    { k: "calc", line: "Net Debt / EBITDA", fmt: "x", bold: true, f: (x, c) => div(x.raw(BS, "Total Net Debt", c), x.flow12("EBITDA", c)) },
    { k: "calc", line: "Net Debt / Equity", fmt: "x", bold: true, f: (x, c) => div(x.raw(BS, "Total Net Debt", c), x.raw(BS, "Controlling Equity", c)) },
    { k: "blank" },
    // Utilidad de 12 meses sobre el patrimonio de un año antes (como la hoja: 2025 = NI 2025 / Equity 2024).
    { k: "calc", line: "ROE", fmt: "pct", f: (x, c) => div(x.flow12("Controlling Net Income", c), x.prevStock("Controlling Equity", c)) },
    { k: "line", line: "Controlling Equity", indent: true },
    // NOPAT de 12 meses (EBIT × (1 − Tax Rate for ROIC)) sobre el capital invertido de un año
    // antes (patrimonio controlador + minoritarios + deuda neta).
    { k: "calc", line: "ROIC", fmt: "pct", f: (x, c) => {
      const ebit = x.flow12("EBIT", c);
      const tax = x.raw(IS, "Tax Rate for ROIC", c) ?? x.raw(IS, "Tax Rate for ROIC", { t: "L" });
      const eq = x.prevStock("Controlling Equity", c), nd = x.prevStock("Total Net Debt", c);
      if (ebit == null || tax == null || eq == null || nd == null) return null;
      return div(ebit * (1 - tax), eq + (x.prevStock("Minorities", c) ?? 0) + nd);
    } },
  ],
  [CF]: [
    { k: "line", line: "CFO", band: true },
    { k: "line", line: "Acquisitions Capex" },
    { k: "line", line: "PP&E Capex" },
    { k: "line", line: "Intangible Capex" },
    { k: "line", line: "PP&E Sale" },
    { k: "line", line: "CFI", band: true },
    { k: "line", line: "Debt changes (Issue + Amort)" },
    { k: "line", line: "Payment of lease liabilities" },
    { k: "line", line: "Interest Paid" },
    { k: "line", line: "Dividends Paid" },
    { k: "line", line: "Stock Buy Back/Issuance" },
    { k: "line", line: "CFF", band: true },
    { k: "line", line: "FX Impact on Cash" },
  ],
};

// ── Plantilla de BANCOS (= hoja "Send Ficha" de bancos) ─────────────────────────
// Ratios bancarios calculados con las líneas subidas. Flujos de 12 meses (año, LTM o suma de
// 4 trimestres) sobre saldos PROMEDIO (cierre actual + cierre un año antes) / 2.
const ofRevenues = (num: string, absolute = false) => (x: Ctx, c: Col) => {
  const n = x.raw(IS, num, c);
  return div(absolute ? abs(n) : n, x.raw(IS, "Revenues", c));
};
const BANK_TEMPLATE: Record<string, TRow[]> = {
  [IS]: [
    { k: "line", line: "Revenues", bold: true },
    { k: "line", line: "Net Interest Income", indent: true },
    { k: "line", line: "Provision Expenses" },
    { k: "line", line: "Operating Expenses" },
    { k: "line", line: "EBT", bold: true, borderTop: true },
    { k: "line", line: "Tax" },
    { k: "line", line: "Minorities" },
    { k: "line", line: "Ectraordinary items / Disc. Oper" },
    { k: "line", line: "Controlling Net Income", bold: true, borderTop: true, borderBottom: true },
    { k: "calc", line: "NII / Revenues", fmt: "pct", f: ofRevenues("Net Interest Income") },
    { k: "calc", line: "Cost / Income", fmt: "pct", f: ofRevenues("Operating Expenses", true) },
    { k: "calc", line: "Provisions / Revenues", fmt: "pct", f: ofRevenues("Provision Expenses", true) },
    { k: "calc", line: "Effective Tax Rate", fmt: "pct", f: (x, c) => div(abs(x.raw(IS, "Tax", c)), x.raw(IS, "EBT", c)) },
    { k: "calc", line: "Net Margin", fmt: "pct", f: ofRevenues("Controlling Net Income") },
    // NIM: NII de 12 meses sobre activos que devengan interés promedio.
    { k: "calc", line: "NIM", fmt: "pct", bold: true, f: (x, c) => div(x.flow12("Net Interest Income", c), x.avgStock("Interest earning assets", c)) },
    // Costo de riesgo: gasto en provisiones de 12 meses sobre colocaciones brutas promedio.
    { k: "calc", line: "Cost of Risk", fmt: "pct", bold: true, f: (x, c) => div(abs(x.flow12("Provision Expenses", c)), x.avgStock("Gross loans", c)) },
  ],
  [BS]: [
    { k: "line", line: "Interest earning assets" },
    { k: "line", line: "Gross loans", bold: true },
    { k: "line", line: "Commercial loans", indent: true },
    { k: "line", line: "Mortgage loans", indent: true },
    { k: "line", line: "Consumer loans", indent: true },
    { k: "line", line: "Allowances for loan losses" },
    { k: "line", line: "Total Assets", bold: true, borderTop: true },
    { k: "line", line: "Total deposits" },
    { k: "line", line: "Minorities" },
    { k: "line", line: "Tangible Equity", bold: true },
    { k: "line", line: "Total Liabilities" },
    { k: "line", line: "Overdue loans", borderTop: true },
    { k: "blank" },
    { k: "calc", line: "Loans / Deposits", fmt: "pct", f: (x, c) => div(x.raw(BS, "Gross loans", c), x.raw(BS, "Total deposits", c)) },
    { k: "calc", line: "Commercial / Loans", fmt: "pct", indent: true, f: (x, c) => div(x.raw(BS, "Commercial loans", c), x.raw(BS, "Gross loans", c)) },
    { k: "calc", line: "Mortgage / Loans", fmt: "pct", indent: true, f: (x, c) => div(x.raw(BS, "Mortgage loans", c), x.raw(BS, "Gross loans", c)) },
    { k: "calc", line: "Consumer / Loans", fmt: "pct", indent: true, f: (x, c) => div(x.raw(BS, "Consumer loans", c), x.raw(BS, "Gross loans", c)) },
    { k: "calc", line: "NPL (Overdue / Loans)", fmt: "pct", bold: true, f: (x, c) => div(x.raw(BS, "Overdue loans", c), x.raw(BS, "Gross loans", c)) },
    { k: "calc", line: "Coverage (Allowances / Overdue)", fmt: "pct", f: (x, c) => div(abs(x.raw(BS, "Allowances for loan losses", c)), x.raw(BS, "Overdue loans", c)) },
    { k: "calc", line: "Allowances / Loans", fmt: "pct", f: (x, c) => div(abs(x.raw(BS, "Allowances for loan losses", c)), x.raw(BS, "Gross loans", c)) },
    { k: "calc", line: "Tangible Equity / Assets", fmt: "pct", f: (x, c) => div(x.raw(BS, "Tangible Equity", c), x.raw(BS, "Total Assets", c)) },
    { k: "calc", line: "Leverage (Assets / Tangible Equity)", fmt: "x", f: (x, c) => div(x.raw(BS, "Total Assets", c), x.raw(BS, "Tangible Equity", c)) },
    { k: "blank" },
    // Utilidad de 12 meses sobre saldos promedio.
    { k: "calc", line: "ROAE (avg. tangible equity)", fmt: "pct", bold: true, f: (x, c) => div(x.flow12("Controlling Net Income", c), x.avgStock("Tangible Equity", c)) },
    { k: "calc", line: "ROAA (avg. assets)", fmt: "pct", f: (x, c) => div(x.flow12("Controlling Net Income", c), x.avgStock("Total Assets", c)) },
  ],
  [CF]: [
    { k: "line", line: "Acquisitions Capex" },
    { k: "line", line: "Dividends Paid" },
    { k: "line", line: "Stock Buy Back/Issuance" },
    // Los bancos chilenos reparten en el año t la utilidad del año t−1.
    { k: "calc", line: "Payout (dividends paid / prior-year NI)", fmt: "pct", f: (x, c) => {
      const prev = x.yearBefore(c);
      return prev ? div(abs(x.flow12("Dividends Paid", c, CF)), x.flow12("Controlling Net Income", prev)) : null;
    } },
  ],
};

function variation(cur: Num, prev: Num, fmt: LastFichaFmt): number | "NM" | null {
  if (cur == null || prev == null) return null;
  if (fmt === "pct" || fmt === "x") return cur - prev;
  if (prev === 0 || Math.sign(cur) * Math.sign(prev) < 0) return "NM";
  return cur / prev - 1; // con ambos negativos (costos) mide el crecimiento en magnitud
}

async function companyNames(): Promise<Map<string, string>> {
  const emp = await prisma.empresasIndustriasV2.findMany({ select: { tickerBloomberg: true, nombreChile: true, nombreLatam: true } });
  const m = new Map<string, string>();
  for (const e of emp) {
    // nombre_chile de una serie viene como "Andina-B": la ficha es de la compañía.
    const k = normBBG(e.tickerBloomberg), nm = (e.nombreChile?.trim() || e.nombreLatam?.trim())?.replace(/-[AB]$/i, "");
    if (k && nm && !m.has(k)) m.set(k, nm);
  }
  return m;
}

export async function GET(request: NextRequest) {
  const tickerParam = request.nextUrl.searchParams.get("ticker");
  try {
    // ── Lista de compañías ──
    if (!tickerParam) {
      // ?region=chile (default) | latam — por country_risk; las de Stock Selection, en las dos (lib/region).
      const region = parseRegion(request.nextUrl.searchParams.get("region"));
      const [coRows, coLast, bkRows, bkLast, names, maestra] = await Promise.all([
        prisma.fichaStatement.groupBy({ by: ["ticker"], _max: { updatedAt: true } }),
        prisma.fichaStatement.groupBy({ by: ["ticker"], where: { periodType: "Q" }, _max: { year: true } }),
        prisma.bankFichaStatement.groupBy({ by: ["ticker"], _max: { updatedAt: true } }),
        prisma.bankFichaStatement.groupBy({ by: ["ticker"], where: { periodType: "Q" }, _max: { year: true } }),
        companyNames(),
        loadMaestraByTicker(),
      ]);
      const inRegion = (t: string) => showsIn(maestra.get(normBBG(t) ?? ""), region);
      const build = async (
        kind: LastFichaKind,
        allRows: { ticker: string; _max: { updatedAt: Date | null } }[],
        last: { ticker: string; _max: { year: number | null } }[],
        maxQ: (ticker: string, year: number) => Promise<number | null>,
      ): Promise<LastFichaCompany[]> => {
        const rows = allRows.filter((r) => inRegion(r.ticker));
        const lastYear = new Map(last.map((r) => [r.ticker, r._max.year]));
        const lastQ = await Promise.all(rows.map(async (r) => {
          const y = lastYear.get(r.ticker);
          if (y == null) return null;
          const q = await maxQ(r.ticker, y);
          return q == null ? null : qLabel(y, q);
        }));
        return rows.map((r, i) => ({
          ticker: r.ticker,
          kind,
          name: names.get(normBBG(r.ticker) ?? "") ?? null,
          lastLabel: lastQ[i],
          updatedAt: (r._max.updatedAt ?? new Date(0)).toISOString(),
        }));
      };
      const companies: LastFichaCompany[] = [
        ...await build("company", coRows, coLast, async (t, y) =>
          (await prisma.fichaStatement.aggregate({ where: { ticker: t, periodType: "Q", year: y }, _max: { quarter: true } }))._max.quarter),
        ...await build("bank", bkRows, bkLast, async (t, y) =>
          (await prisma.bankFichaStatement.aggregate({ where: { ticker: t, periodType: "Q", year: y }, _max: { quarter: true } }))._max.quarter),
      ].sort((a, b) => (a.name ?? a.ticker).localeCompare(b.name ?? b.ticker));
      return NextResponse.json({ companies });
    }

    // ── Una compañía ──
    const ticker = normalizeTicker(tickerParam);
    const kind: LastFichaKind = request.nextUrl.searchParams.get("kind") === "bank" ? "bank" : "company";
    const template = kind === "bank" ? BANK_TEMPLATE : TEMPLATE;
    const [st, kp, names] = await Promise.all([
      kind === "bank"
        ? prisma.bankFichaStatement.findMany({ where: { ticker }, orderBy: { id: "asc" } })
        : prisma.fichaStatement.findMany({ where: { ticker }, orderBy: { id: "asc" } }),
      kind === "bank"
        ? prisma.bankFichaKpi.findMany({ where: { ticker }, orderBy: { id: "asc" } })
        : prisma.fichaKpi.findMany({ where: { ticker }, orderBy: { id: "asc" } }),
      companyNames(),
    ]);
    if (st.length === 0 && kp.length === 0) {
      return NextResponse.json({ error: `No hay ficha cargada para ${ticker}` }, { status: 404 });
    }

    // Períodos
    const years = [...new Set([...st, ...kp].filter((r) => r.periodType === "A").map((r) => r.year))].sort((a, b) => a - b);
    const qSet = new Map<number, { fy: number; q: number }>();
    for (const r of [...st, ...kp]) if (r.periodType === "Q") qSet.set(qIdx(r.year, r.quarter), { fy: r.year, q: r.quarter });
    const periods = [...qSet.entries()].sort((a, b) => b[0] - a[0]).map(([, p]) => ({ ...p, label: qLabel(p.fy, p.q) }));
    if (periods.length === 0) {
      return NextResponse.json({ error: `La ficha de ${ticker} no tiene trimestres cargados` }, { status: 404 });
    }
    const fy = Number(request.nextUrl.searchParams.get("fy")), q = Number(request.nextUrl.searchParams.get("q"));
    const base = periods.find((p) => p.fy === fy && p.q === q) ?? periods[0];
    const baseI = qIdx(base.fy, base.q);
    const fromIdx = (i: number) => ({ fy: Math.floor(i / 4), q: (i % 4) + 1 });
    const quarters = Array.from({ length: N_QUARTERS }, (_, k) => fromIdx(baseI - (N_QUARTERS - 1) + k))
      .map((p) => ({ ...p, label: qLabel(p.fy, p.q) }));
    const yoyP = fromIdx(baseI - 4), qoqP = fromIdx(baseI - 1);
    const ltmRow = [...st, ...kp].find((r) => r.periodType === "L");
    const ltmI = ltmRow ? qIdx(ltmRow.year, ltmRow.quarter) : null;
    // Acumulados: el par más nuevo ("Acumulado" = año mayor; "Acumulado n-1" = el anterior).
    const ytdRow = [...st, ...kp].filter((r) => r.periodType === "Y").sort((a, b) => b.year - a.year)[0];
    const ytdHead = (y: number) => `${ytdRow!.quarter * 3}M ${y}`;

    // Valores: "statement|<sección>|<línea>|<A2025 · L · Y2026 · Q8105>"
    const pk = (c: Col) => (c.t === "A" ? `A${c.y}` : c.t === "L" ? "L" : c.t === "Y" ? `Y${c.y}` : `Q${c.i}`);
    const colOf = (r: { periodType: string; year: number; quarter: number }): Col =>
      r.periodType === "A" ? { t: "A", y: r.year } : r.periodType === "L" ? { t: "L" } : r.periodType === "Y" ? { t: "Y", y: r.year } : { t: "Q", i: qIdx(r.year, r.quarter) };
    const vals = new Map<string, number>();
    const lineOrder = new Map<string, { section: string; line: string; order: number }>(); // statements subidos
    for (const r of st) {
      vals.set(`statement|${r.section}|${r.line}|${pk(colOf(r))}`, Number(r.value));
      lineOrder.set(`${r.section}|${r.line}`, { section: r.section, line: r.line, order: r.lineOrder });
    }

    const get = (sec: string, line: string, key: string): Num => vals.get(`statement|${sec}|${line}|${key}`) ?? null;
    const ctx: Ctx = {
      raw: (sec, line, c) => {
        const v = get(sec, line, pk(c));
        if (v != null || (sec !== BS && !(sec === SS_SECTION && SS_STOCK_LINES.has(line)))) return v;
        // Balance sin valor propio en LTM / acumulado: el saldo del trimestre al que llegan.
        if (c.t === "L" && ltmI != null) return get(sec, line, `Q${ltmI}`);
        if (c.t === "Y" && ytdRow) return get(sec, line, `Q${qIdx(c.y, ytdRow.quarter)}`);
        return null;
      },
      flow12: (line, c, sec = IS) => {
        if (c.t === "Y") return null; // un acumulado no es un flujo de 12 meses
        if (c.t !== "Q") return get(sec, line, pk(c));
        // 4Q: el año completo sirve igual (y evita depender de que estén los 4 trimestres).
        if (c.i % 4 === 3) { const a = get(sec, line, `A${Math.floor(c.i / 4)}`); if (a != null) return a; }
        let s = 0;
        for (let i = c.i - 3; i <= c.i; i++) { const v = get(sec, line, `Q${i}`); if (v == null) return null; s += v; }
        return s;
      },
      avgStock: (line, c) => {
        const cur = ctx.raw(BS, line, c), prev = ctx.prevStock(line, c);
        return cur == null || prev == null ? null : (cur + prev) / 2;
      },
      yearBefore: (c) =>
        c.t === "A" ? { t: "A", y: c.y - 1 }
        : c.t === "Q" ? { t: "Q", i: c.i - 4 }
        : c.t === "L" && ltmI != null ? { t: "Q", i: ltmI - 4 }
        : null,
      prevStock: (line, c) => {
        if (c.t === "Y") return null;
        const i = c.t === "A" ? null : c.t === "L" ? ltmI : c.i;
        if (i == null) return c.t === "A" ? get(BS, line, `A${c.y - 1}`) : null;
        return get(BS, line, `Q${i - 4}`) ?? ((i - 4) % 4 === 3 ? get(BS, line, `A${Math.floor((i - 4) / 4)}`) : null);
      },
    };

    // Una fila con sus valores en todas las columnas + la variación del base.
    const cols = {
      annual: years.map((y): Col => ({ t: "A", y })),
      quarterly: quarters.map((p): Col => ({ t: "Q", i: qIdx(p.fy, p.q) })),
    };
    const makeRow = (meta: Omit<LastFichaRow, "annual" | "ltm" | "ytdPrev" | "ytd" | "quarterly" | "yoy" | "qoq">, at: (c: Col) => Num): LastFichaRow => ({
      ...meta,
      annual: cols.annual.map(at),
      ltm: ltmRow ? at({ t: "L" }) : null,
      ytdPrev: ytdRow ? at({ t: "Y", y: ytdRow.year - 1 }) : null,
      ytd: ytdRow ? at({ t: "Y", y: ytdRow.year }) : null,
      quarterly: cols.quarterly.map(at),
      yoy: variation(at({ t: "Q", i: baseI }), at({ t: "Q", i: baseI - 4 }), meta.fmt),
      qoq: variation(at({ t: "Q", i: baseI }), at({ t: "Q", i: baseI - 1 }), meta.fmt),
    });

    // Estados: plantilla + "Otros datos" con lo subido que la plantilla no usa.
    const used = new Set<string>();
    const sections: LastFichaSection[] = [];
    // Primero el bloque "Stock Selection" (lib/fichaSs), sólo si la ficha lo trae: es lo que
    // usa el SS, en el orden fijo de SS_LINES.
    if (st.some((r) => r.section === SS_SECTION)) {
      const rows = ssLinesOf(kind).map((l) => {
        used.add(`${SS_SECTION}|${l.line}`);
        return makeRow(
          { source: "statement", section: SS_SECTION, line: l.line, kind: "value", fmt: "num", computed: false,
            bold: l.metric === "ebitda" || l.metric === "utilidad" || l.metric === "debt" || (kind === "bank" && l.metric === "equity") },
          (c) => ctx.raw(SS_SECTION, l.line, c),
        );
      });
      sections.push({ source: "statement", section: SS_SECTION, title: "Stock Selection", rows });
    }
    for (const sec of [IS, BS, CF]) {
      const rows = template[sec].map((t): LastFichaRow => {
        if (t.k === "blank") {
          return makeRow({ source: "statement", section: sec, line: "", kind: "blank", fmt: "num", computed: false }, () => null);
        }
        const style: Style = { indent: t.indent, bold: t.bold, borderTop: t.borderTop, borderBottom: t.borderBottom, band: t.band };
        const meta = { source: "statement" as const, section: sec, line: t.line, kind: "value" as const, ...style };
        if (t.k === "calc") return makeRow({ ...meta, fmt: t.fmt, computed: true }, (c) => t.f(ctx, c));
        const from = t.from ?? sec;
        used.add(`${from}|${t.line}`);
        return makeRow({ ...meta, fmt: t.fmt ?? "num", computed: false }, (c) => ctx.raw(from, t.line, c));
      });
      sections.push({ source: "statement", section: sec, title: sec, rows });
    }
    // Comentario de PP&E: es la línea del balance aunque se muestre en el estado de resultados.
    for (const s of sections) if (s.section === IS) for (const r of s.rows) if (r.line === "PP&E") r.section = BS;

    const SEC_ORDER = [SS_SECTION, IS, BS, CF];
    const others = [...lineOrder.values()]
      .filter((l) => !used.has(`${l.section}|${l.line}`))
      .sort((a, b) => SEC_ORDER.indexOf(a.section) - SEC_ORDER.indexOf(b.section) || a.order - b.order)
      .map((l) => makeRow(
        { source: "statement", section: l.section, line: l.line, kind: "value", fmt: PCT_RE.test(l.line) ? "pct" : "dec", computed: false },
        (c) => ctx.raw(l.section, l.line, c),
      ));

    // KPIs: un bloque por subtítulo, en el orden de la planilla.
    const kpiVals = new Map<string, number>();
    const kpiSecs = new Map<string, Map<string, number>>(); // sección → kpi → orden
    for (const r of kp) {
      kpiVals.set(`${r.section}|${r.kpi}|${pk(colOf(r))}`, Number(r.value));
      if (!kpiSecs.has(r.section)) kpiSecs.set(r.section, new Map());
      kpiSecs.get(r.section)!.set(r.kpi, r.kpiOrder);
    }
    // Nombre: "(x)" → múltiplo, "%" → porcentaje (ni la sección ni palabras como "margin"), "(_)" →
    // un nivel más de sangría (no se muestra), "(blank)" → fila vacía. Ver lib/fichaKpi.
    for (const [section, kpis] of kpiSecs) {
      const rows = [...kpis.entries()].sort((a, b) => a[1] - b[1]).map(([line]) =>
        isBlankKpi(line)
          ? makeRow({ source: "kpi", section, line, kind: "blank", fmt: "dec", computed: false }, () => null)
          : makeRow(
            { source: "kpi", section, line, label: kpiLabel(line), kind: "value", fmt: kpiFmt(line),
              computed: false, indent: true, level: 1 + kpiIndent(line) },
            (c) => kpiVals.get(`${section}|${line}|${pk(c)}`) ?? null,
          ));
      sections.push({ source: "kpi", section, title: "KPIs", rows });
    }
    if (others.length) sections.push({ source: "statement", section: "Otros", title: "Otros datos de la ficha", rows: others });

    // Comentarios: ficha_comments para empresas y bancos (el ticker no se repite entre ambas).
    const comments = await prisma.fichaComment.findMany({ where: { ticker, year: base.fy, quarter: base.q } });
    // La fila subida más recientemente manda: su moneda y su FX son los de la última carga.
    const latest = [...st, ...kp].reduce((mx, r) => (r.updatedAt > mx.updatedAt ? r : mx));
    const fx = latest.fx == null ? null : Number(latest.fx);

    // CLP → USD: sólo montos de los estados (y Market Cap). Los ratios ya están calculados y
    // no cambian; las variaciones % tampoco.
    const converted = latest.currency === "CLP" && fx != null && fx > 0 && request.nextUrl.searchParams.get("ccy") !== "local";
    if (converted) {
      const conv = (v: Num) => (v == null ? null : v / fx!);
      const money = (r: LastFichaRow) =>
        r.kind === "value" && !r.computed && r.source === "statement" && (r.fmt === "num" || r.line === "Market Cap");
      for (const s of sections) for (const r of s.rows) if (money(r)) {
        r.annual = r.annual.map(conv); r.quarterly = r.quarterly.map(conv);
        r.ltm = conv(r.ltm); r.ytdPrev = conv(r.ytdPrev); r.ytd = conv(r.ytd);
      }
    }

    const payload: LastFichaPayload = {
      ticker,
      kind,
      name: names.get(normBBG(ticker) ?? "") ?? null,
      currency: converted ? "USD" : latest.currency,
      reportedCurrency: latest.currency,
      converted,
      fx,
      updatedAt: latest.updatedAt.toISOString(),
      periods, base, years, quarters,
      ltmLabel: ltmRow ? qLabel(ltmRow.year, ltmRow.quarter) : null,
      ytd: ytdRow ? { prev: ytdHead(ytdRow.year - 1), cur: ytdHead(ytdRow.year) } : null,
      yoyLabel: `${base.label} vs ${qLabel(yoyP.fy, yoyP.q)}`,
      qoqLabel: `${base.label} vs ${qLabel(qoqP.fy, qoqP.q)}`,
      sections,
      comments: comments.map((c) => ({
        source: c.source as LastFichaComment["source"], section: c.section, line: c.line,
        target: c.target, comment: c.comment,
        updatedBy: c.updatedBy ?? c.createdBy, updatedAt: c.updatedAt.toISOString(),
      })),
    };
    return NextResponse.json(payload);
  } catch (e) {
    console.error("[last-ficha]", e);
    return NextResponse.json({ error: "Error interno del servidor", details: String(e) }, { status: 500 });
  }
}
