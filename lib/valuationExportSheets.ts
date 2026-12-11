/**
 * Hojas "DCF" y "TIR" del export a Excel del modelo de analista (empresas y bancos).
 *
 * Van con FÓRMULAS VIVAS de Excel: los supuestos (fecha, WACC/Ke, g, múltiplo de salida…)
 * quedan en celdas de input (texto azul) y todo lo derivado se recalcula al cambiarlos.
 * Cada fórmula lleva además su valor ya calculado (v) para que la planilla se vea bien
 * antes de recalcular. Las tablas de sensibilidad sí van como VALORES (Excel necesitaría
 * una tabla de datos), y lo dicen.
 *
 * Misma lógica que la web (lib/modelDcf, lib/modelIrr):
 *  • DCF valorado a hoy, período = (31-dic − fecha) / 365, año en curso sólo por la parte
 *    por correr (MIN(1, período)), perpetuidad descontada con el factor del último año.
 *    Bancos (closedYears): años completos, período = año − año de la fecha de valoración.
 *  • TIR = XIRR de los flujos totales al accionista en sus fechas.
 */
import * as XLSX from "xlsx-js-style";
import type { DcfFlow, FcffLine } from "@/lib/modelDcf";
import { computeModelIrr, type IrrResult, type IrrYearInput } from "@/lib/modelIrr";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type XCell = Record<string, any>;

// ── Estilos (manual PATRIA; Excel no soporta alpha → tonos aplanados sobre blanco) ──
const fill = (rgb: string) => ({ patternType: "solid", fgColor: { rgb } });
const F_HDR  = fill("0D0D38");
const F_SUB  = fill("2044DC");
const F_SOFT = fill("F5F7FD");
const F_EST  = fill("FFF4EC");
const F_IN   = fill("FFF9DB");   // celda de input editable
const BORDER = { style: "thin", color: { rgb: "D5D9E8" } };
const BOX    = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };

const NF = {
  amt:   "#,##0;(#,##0)",
  price: "#,##0.00;(#,##0.00)",
  pct:   "0.0%",
  per:   "0.00",
  df:    "0.000",
  mult:  "0.0\"x\"",
  date:  "dd-mmm-yyyy",
};

type Look = "plain" | "input" | "main" | "sub" | "total" | "pv";
function style(look: Look, numFmt?: string, align: "left" | "center" | "right" = "center"): object {
  const font: Record<string, unknown> = { name: "Arial", sz: 10, color: { rgb: "0D0D38" } };
  let f: object | undefined;
  if (look === "input") { font.color = { rgb: "2044DC" }; font.bold = true; f = F_IN; }
  if (look === "main")  font.bold = true;
  if (look === "sub")   { font.italic = true; font.color = { rgb: "5A5A85" }; f = F_SOFT; }
  if (look === "total") { font.bold = true; f = F_EST; }
  if (look === "pv")    { font.bold = true; font.color = { rgb: "FFFFFF" }; f = F_SUB; }
  return { font, ...(f ? { fill: f } : {}), alignment: { horizontal: align }, border: BOX, ...(numFmt ? { numFmt } : {}) };
}
const HDR_STYLE = { font: { name: "Arial", sz: 10, bold: true, color: { rgb: "FFFFFF" } }, fill: F_HDR, alignment: { horizontal: "center" } };
const TITLE_STYLE = { font: { name: "Arial", sz: 13, bold: true, color: { rgb: "0D0D38" } } };
const NOTE_STYLE = { font: { name: "Arial", sz: 9, italic: true, color: { rgb: "5A5A85" } }, alignment: { horizontal: "left" } };

/** Constructor mínimo de hoja: celdas por (fila, col) 0-indexadas y referencias A1. */
class Sheet {
  cells: Record<string, XCell> = {};
  maxR = 0; maxC = 0;
  static ref(r: number, c: number, abs = false) {
    const a = XLSX.utils.encode_cell({ r, c });
    return abs ? a.replace(/^([A-Z]+)(\d+)$/, "$$$1$$$2") : a;
  }
  put(r: number, c: number, cell: XCell) {
    this.cells[Sheet.ref(r, c)] = cell;
    this.maxR = Math.max(this.maxR, r); this.maxC = Math.max(this.maxC, c);
  }
  text(r: number, c: number, v: string, s: object = style("plain", undefined, "left")) { this.put(r, c, { t: "s", v, s }); }
  num(r: number, c: number, v: number | null, s: object) {
    if (v === null || !isFinite(v)) this.put(r, c, { t: "s", v: "", s });
    else this.put(r, c, { t: "n", v, s });
  }
  /** Fórmula (sin "=") con su valor calculado como caché. */
  fx(r: number, c: number, f: string, v: number | null, s: object) {
    this.put(r, c, { t: "n", f, ...(v !== null && isFinite(v) ? { v } : {}), s });
  }
  toWs(colWidths: number[], frozen?: { rows: number; cols: number }) {
    const ws: Record<string, unknown> = { ...this.cells };
    ws["!ref"]  = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: this.maxR, c: this.maxC } });
    ws["!cols"] = colWidths.map(wch => ({ wch }));
    if (frozen) ws["!views"] = [{ state: "frozen", xSplit: frozen.cols, ySplit: frozen.rows }];
    return ws;
  }
}

/** Fecha JS → número de serie de Excel (días desde 1899-12-30). */
const excelSerial = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000 + 25569;
const isoSerial   = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86_400_000 + 25569; };

// ═══════════════════════════════════════════════════════════════════════════════
// DCF
// ═══════════════════════════════════════════════════════════════════════════════

export interface DcfSheetInput {
  title:        string;                 // p.ej. "ENAEX CI EQUITY · modelo 2026-11-30"
  ccyLabel:     string;                 // p.ej. " (USD mn)"
  mode:         "fcff" | "ddm";
  asOf:         Date;
  rate:         number;
  growth:       number;
  includeCurrent: boolean;
  /** Años calendario cerrados (bancos): `asOf` es el 31-dic previo al primer flujo. */
  closedYears?: boolean;
  /** Flujo terminal: null = el sugerido. En fcff el sugerido es el FCFF del último año (va como fórmula). */
  terminalOverride: number | null;
  terminalSuggested: number | null;
  flows:        DcfFlow[];
  lines:        FcffLine[];             // [fcff]
  bridge:       { label: string; value: number }[];
  refMcap:      number | null;
  refPrice:     number | null;
  tv:           number | null;
  pvTv:         number | null;
  pvFlows:      number;
  ev:           number | null;
  equity:       number | null;
  price:        number | null;
  upside:       number | null;
  /** Sensibilidad: precio implícito por (tasa, g). */
  sens:         { rates: number[]; growths: number[]; prices: (number | null)[][] };
}

export function buildDcfSheet(d: DcfSheetInput) {
  const s = new Sheet();
  const rateLbl = d.mode === "fcff" ? "WACC" : "Ke";
  s.text(0, 0, `${d.mode === "fcff" ? "DCF · FCFF at WACC" : "DDM · Dividends + buybacks at Ke"} · ${d.title}`, TITLE_STYLE);
  s.text(1, 0, "Yellow cells with blue text = editable assumptions; everything else recalculates.", NOTE_STYLE);

  // ── Supuestos ──
  const R_DATE = 3, R_RATE = 4, R_G = 5;
  s.text(R_DATE, 0, "Valuation date");
  s.num(R_DATE, 1, excelSerial(d.asOf), style("input", NF.date));
  s.text(R_RATE, 0, rateLbl);
  s.num(R_RATE, 1, d.rate, style("input", NF.pct));
  s.text(R_G, 0, "Terminal growth (g)");
  s.num(R_G, 1, d.growth, style("input", NF.pct));
  s.text(6, 0, d.closedYears ? "Cash flows" : "Current year");
  s.text(6, 1, d.closedYears ? `Full calendar years (first flow = ${d.flows[0]?.year})`
    : d.includeCurrent ? "Included (remaining part only)" : "Excluded (first flow = next full year)", style("plain", undefined, "left"));
  const DATE = Sheet.ref(R_DATE, 1, true), RATE = Sheet.ref(R_RATE, 1, true), G = Sheet.ref(R_G, 1, true);

  // ── Tabla de flujos: columna A = concepto, B.. = años de flujo ──
  const R_HDR = 8;
  const years = d.flows.map(f => f.year);
  const col   = (i: number) => 1 + i;
  s.text(R_HDR, 0, `${d.mode === "fcff" ? "DCF" : "DDM"}${d.ccyLabel}`, { ...HDR_STYLE, alignment: { horizontal: "left" } });
  years.forEach((y, i) => s.text(R_HDR, col(i), `${y}E`, HDR_STYLE));

  let r = R_HDR + 1;
  const rowOf: Record<string, number> = {};
  const lineOf = new Map(d.lines.map(l => [l.year, l]));
  const A = (key: string, i: number) => Sheet.ref(rowOf[key], col(i));

  // Período (años desde la fecha al 31-dic del año)
  rowOf.period = r;
  s.text(r, 0, d.closedYears ? "Discount period (full years)" : "Discount period (years to 31-Dec)", style("sub", undefined, "left"));
  d.flows.forEach((f, i) => s.fx(r, col(i),
    d.closedYears ? `${f.year}-YEAR(${DATE})` : `MAX(0,(DATE(${f.year},12,31)-${DATE})/365)`, f.period, style("sub", NF.per)));
  r++;

  if (d.mode === "fcff") {
    const L = (i: number) => lineOf.get(years[i])!;
    const input = (key: string, label: string, get: (l: FcffLine) => number | null, nf: string) => {
      rowOf[key] = r;
      s.text(r, 0, label, style("plain", undefined, "left"));
      years.forEach((_, i) => s.num(r, col(i), get(L(i)), style("input", nf)));
      r++;
    };
    // Derivada: fórmula si están todos los insumos; si no, el valor del modelo.
    const derived = (key: string, label: string, look: Look, nf: string,
                     get: (l: FcffLine) => number | null, f: (i: number) => string | null) => {
      rowOf[key] = r;
      s.text(r, 0, label, style(look, undefined, "left"));
      years.forEach((_, i) => {
        const formula = f(i);
        if (formula) s.fx(r, col(i), formula, get(L(i)), style(look, nf));
        else s.num(r, col(i), get(L(i)), style(look, nf));
      });
      r++;
    };
    const has = (i: number, ...keys: (keyof FcffLine)[]) => keys.every(k => L(i)[k] !== null);

    input("rev", "Net Revenue", l => l.revenue, NF.amt);
    input("mg", "EBIT Mg", l => l.ebitMg, NF.pct);
    derived("ebit", "EBIT = Revenue × Mg", "main", NF.amt, l => l.ebit,
      i => has(i, "revenue", "ebitMg") ? `${A("rev", i)}*${A("mg", i)}` : null);
    input("tax", "Tax Rate", l => l.taxRate, NF.pct);
    derived("nopat", "NOPAT = EBIT × (1 − t)", "main", NF.amt, l => l.nopat,
      i => `${A("ebit", i)}*(1-${A("tax", i)})`);
    input("daPct", "D&A % Revenue", l => l.daPct, NF.pct);
    derived("da", "(+) D&A", "plain", NF.amt, l => l.da,
      i => has(i, "revenue", "daPct") ? `${A("rev", i)}*${A("daPct", i)}` : null);
    input("capexPct", "Capex % Revenue", l => l.capexPct, NF.pct);
    derived("capex", "(−) Capex", "plain", NF.amt, l => l.capex,
      i => has(i, "revenue", "capexPct") ? `-${A("rev", i)}*${A("capexPct", i)}` : null);
    input("as", "(+) Asset sales", l => l.assetSales, NF.amt);
    input("dwc", "(−) Change in WK", l => l.dwc, NF.amt);
    derived("fcff", "FCFF", "total", NF.amt, l => l.fcff,
      i => `${A("nopat", i)}+N(${A("da", i)})+N(${A("capex", i)})+N(${A("as", i)})+N(${A("dwc", i)})`);
  } else {
    rowOf.fcff = r;
    s.text(r, 0, "Dividends + buybacks", style("plain", undefined, "left"));
    d.flows.forEach((f, i) => s.num(r, col(i), f.fullFlow, style("input", NF.amt)));
    r++;
  }

  rowOf.frac = r;
  s.text(r, 0, "% of year included", style("sub", undefined, "left"));
  d.flows.forEach((f, i) => s.fx(r, col(i), `MIN(1,${A("period", i)})`, f.fraction, style("sub", NF.pct)));
  r++;
  rowOf.flow = r;
  s.text(r, 0, "Flow to discount", style("main", undefined, "left"));
  d.flows.forEach((f, i) => s.fx(r, col(i), `${A("fcff", i)}*${A("frac", i)}`, f.flow, style("main", NF.amt)));
  r++;
  rowOf.df = r;
  s.text(r, 0, "Discount factor", style("sub", undefined, "left"));
  d.flows.forEach((f, i) => s.fx(r, col(i), `1/(1+${RATE})^${A("period", i)}`, f.df, style("sub", NF.df)));
  r++;
  rowOf.pv = r;
  s.text(r, 0, "Present value", style("pv", undefined, "left"));
  d.flows.forEach((f, i) => s.fx(r, col(i), `${A("flow", i)}*${A("df", i)}`, f.pv, style("pv", NF.amt)));
  r++;

  // ── Del valor al precio (columna B) ──
  r += 1;
  const n    = d.flows.length;
  const last = n - 1;
  s.text(r, 0, `FROM VALUE TO PRICE${d.ccyLabel}`, { ...HDR_STYLE, alignment: { horizontal: "left" } });
  s.text(r, 1, "", HDR_STYLE);
  r++;
  const put = (label: string, look: Look, nf: string, f: string | null, v: number | null) => {
    s.text(r, 0, label, style(look === "input" ? "plain" : look, undefined, "left"));
    if (f) s.fx(r, 1, f, v, style(look, nf)); else s.num(r, 1, v, style(look, nf));
    return Sheet.ref(r++, 1);
  };
  const lastYear = years[last];
  const tf = d.terminalOverride === null && d.mode === "fcff" && n > 0
    ? put(`Terminal flow (FCFF ${lastYear}E)`, "plain", NF.amt, A("fcff", last), d.terminalSuggested)
    : put(`Terminal flow (${lastYear}E)`, "input", NF.amt, null, d.terminalOverride ?? d.terminalSuggested);
  const tv    = put(`Terminal value at 31-Dec-${lastYear} = TF × (1 + g) / (${rateLbl} − g)`, "plain", NF.amt, `${tf}*(1+${G})/(${RATE}-${G})`, d.tv);
  const pvTv  = put("PV of terminal value", "main", NF.amt, `${tv}*${A("df", last)}`, d.pvTv);
  const pvF   = put(`PV of flows (${n} years)`, "main", NF.amt, `SUM(${A("pv", 0)}:${A("pv", last)})`, d.pvFlows);
  const ev    = put(d.mode === "fcff" ? "Enterprise Value" : "Equity value", "total", NF.amt, `${pvF}+${pvTv}`, d.ev);
  const bridgeRefs = d.bridge.map(b => put(`− ${b.label}`, "input", NF.amt, null, b.value));
  const eq    = bridgeRefs.length
    ? put("Equity value", "total", NF.amt, `${ev}-${bridgeRefs.join("-")}`, d.equity)
    : ev;
  const mcap  = put("Current market cap (model scale)", "input", NF.amt, null, d.refMcap);
  const px    = put("Current price (LCCY)", "input", NF.price, null, d.refPrice);
  const impl  = put("Implied price (LCCY) = price × equity / market cap", "pv", NF.price, `${px}*${eq}/${mcap}`, d.price);
  put("Upside", "main", NF.pct, `${impl}/${px}-1`, d.upside);
  put("Terminal value share", "sub", NF.pct, `${pvTv}/${ev}`, d.ev ? (d.pvTv ?? 0) / d.ev : null);

  // ── Sensibilidad (valores) ──
  r += 1;
  s.text(r, 0, `Sensitivity: implied price (LCCY) · ${rateLbl} (rows) × g (columns)`, style("main", undefined, "left"));
  r++;
  s.text(r, 0, `${rateLbl} \\ g`, { ...HDR_STYLE, alignment: { horizontal: "left" } });
  d.sens.growths.forEach((g, j) => s.num(r, 1 + j, g, { ...HDR_STYLE, numFmt: NF.pct }));
  r++;
  d.sens.rates.forEach((rt, i) => {
    s.num(r, 0, rt, { ...style("main", NF.pct, "left") });
    d.sens.growths.forEach((_, j) => s.num(r, 1 + j, d.sens.prices[i]?.[j] ?? null, style("plain", NF.price)));
    r++;
  });
  s.text(r, 0, "Values computed on the web with the assumptions at export time; they do not recalculate.", NOTE_STYLE);

  return s.toWs([62, ...Array.from({ length: Math.max(n, d.sens.growths.length) }, () => 14)], { rows: R_HDR + 1, cols: 1 });
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIR
// ═══════════════════════════════════════════════════════════════════════════════

export interface IrrSheetInput {
  title:      string;
  ccyLabel:   string;
  mode:       "pe" | "pbv";
  baseLabel:  string;                 // "Net Income" | "Controlling Equity"
  asOf:       Date;
  result:     IrrResult;
  years:      IrrYearInput[];         // años utilizables (para la sensibilidad)
  horizon:    number;
  entryPrice: number | null;
  refPrice:   number | null;
  entryScale: number;
  includeBuybacks: boolean;
  ke:         number;
  exitPe:     number;                 // [pe]
  sustRoe:    number;                 // [pbv]
  growth:     number;                 // [pbv]
  divOverrides:  Record<number, number>;
  baseOverrides: Record<number, number>;
  /** Filas de la sensibilidad: etiqueta y múltiplo de salida. */
  sensRows:   { label: string; mult: number }[];
}

export function buildIrrSheet(d: IrrSheetInput) {
  const s = new Sheet();
  const multLbl = d.mode === "pe" ? "P/E" : "P/BV";
  s.text(0, 0, `Implied IRR (XIRR) · total shareholder flows · exit at ${multLbl} · ${d.title}`, TITLE_STYLE);
  s.text(1, 0, "Yellow cells with blue text = editable assumptions; everything else recalculates.", NOTE_STYLE);

  let r = 3;
  const put = (label: string, look: Look, nf: string, f: string | null, v: number | null) => {
    s.text(r, 0, label, style(look === "input" ? "plain" : look, undefined, "left"));
    if (f) s.fx(r, 1, f, v, style(look, nf)); else s.num(r, 1, v, style(look, nf));
    return Sheet.ref(r++, 1, true);
  };
  const flows = d.result.flows;
  const n     = flows.length - 1;   // años de flujo

  put("Entry date", "input", NF.date, null, excelSerial(d.asOf));
  const px    = put("Entry price (LCCY)", "input", NF.price, null, d.entryPrice);
  const pxRef = put("Market price behind the market cap (LCCY)", "plain", NF.price, null, d.refPrice);
  const mcap0 = put("Market cap at market price (model scale)", "plain", NF.amt, null, d.result.baseMcap);
  const entry = put("Entry market cap = market cap × entry price / market price", "main", NF.amt,
    d.entryPrice !== null && d.refPrice ? `${mcap0}*${px}/${pxRef}` : `${mcap0}`, d.result.entry);
  let mult: string, ke: string;
  if (d.mode === "pe") {
    mult = put("Exit P/E", "input", NF.mult, null, d.exitPe);
    ke   = put("Ke (hurdle)", "input", NF.pct, null, d.ke);
  } else {
    const roe = put("Sustainable ROE", "input", NF.pct, null, d.sustRoe);
    const g   = put("Long-term growth (g)", "input", NF.pct, null, d.growth);
    ke   = put("Ke (theoretical P/BV rate and hurdle)", "input", NF.pct, null, d.ke);
    mult = put("Theoretical exit P/BV = (ROE − g) / (Ke − g)", "main", NF.mult, `(${roe}-${g})/(${ke}-${g})`,
      d.ke > d.growth ? (d.sustRoe - d.growth) / (d.ke - d.growth) : null);
  }
  s.text(r, 0, "Buybacks");
  s.text(r++, 1, d.includeBuybacks ? "Included in the flow" : "Excluded", style("plain", undefined, "left"));

  // ── Flujos: columna A = concepto, B = hoy, C.. = años ──
  r += 1;
  const R_HDR = r;
  s.text(r, 0, `Cash flows${d.ccyLabel}`, { ...HDR_STYLE, alignment: { horizontal: "left" } });
  flows.forEach((f, i) => s.text(r, 1 + i, f.t === 0 ? "Today" : `${f.year}E`, HDR_STYLE));
  r++;
  const R_DATE = r, R_DIV = r + 1, R_BASE = r + 2, R_EXIT = r + 3, R_TOT = r + 4;
  s.text(R_DATE, 0, "Flow date", style("sub", undefined, "left"));
  s.text(R_DIV,  0, d.includeBuybacks ? "Dividends + buybacks" : "Dividends", style("plain", undefined, "left"));
  s.text(R_BASE, 0, `Exit base (${d.baseLabel})`, style("plain", undefined, "left"));
  s.text(R_EXIT, 0, `Exit value = base × ${multLbl}`, style("main", undefined, "left"));
  s.text(R_TOT,  0, "Total flow", style("pv", undefined, "left"));
  flows.forEach((f, i) => {
    const c = 1 + i;
    if (i === 0) {
      s.fx(R_DATE, c, `${Sheet.ref(3, 1)}`, isoSerial(f.date), style("sub", NF.date));
      s.text(R_DIV, c, "", style("plain")); s.text(R_BASE, c, "", style("plain")); s.text(R_EXIT, c, "", style("main"));
      s.fx(R_TOT, c, `-${entry}`, f.total, style("pv", NF.amt));
      return;
    }
    // 31-dic del año, o la fecha de entrada si ya pasó (igual que la web).
    s.fx(R_DATE, c, `MAX(DATE(${f.year},12,31),${Sheet.ref(3, 1, true)})`, isoSerial(f.date), style("sub", NF.date));
    s.num(R_DIV, c, f.dividend, style("input", NF.amt));
    s.num(R_BASE, c, f.exitBase, style("input", NF.amt));
    if (i === n) s.fx(R_EXIT, c, `${Sheet.ref(R_BASE, c)}*${mult}`, f.exit, style("main", NF.amt));
    else s.text(R_EXIT, c, "", style("main"));
    s.fx(R_TOT, c, i === n ? `${Sheet.ref(R_DIV, c)}+${Sheet.ref(R_EXIT, c)}` : `${Sheet.ref(R_DIV, c)}`, f.total, style("pv", NF.amt));
  });
  r = R_TOT + 2;

  const span = (row: number) => `${Sheet.ref(row, 1)}:${Sheet.ref(row, 1 + n)}`;
  const irr = put(`Implied IRR (${n}Y) = XIRR(total flow, dates)`, "pv", NF.pct, `XIRR(${span(R_TOT)},${span(R_DATE)})`, d.result.irr);
  put("Spread vs Ke", "main", NF.pct, `${irr}-${ke}`, d.result.irr !== null ? d.result.irr - d.ke : null);

  // ── Sensibilidad (valores) ──
  r += 1;
  s.text(r++, 0, `Sensitivity: IRR (${n}Y) by ${d.mode === "pe" ? "exit P/E" : "sustainable ROE"}`, style("main", undefined, "left"));
  s.text(r, 0, d.mode === "pe" ? "Exit P/E" : "Sustainable ROE", { ...HDR_STYLE, alignment: { horizontal: "left" } });
  s.text(r++, 1, "IRR", HDR_STYLE);
  for (const row of d.sensRows) {
    const v = computeModelIrr(d.years, {
      horizon: d.horizon, exitMultiple: row.mult, entryScale: d.entryScale, includeBuybacks: d.includeBuybacks,
      asOf: d.asOf, divOverrides: d.divOverrides, baseOverrides: d.baseOverrides,
    }).irr;
    s.text(r, 0, row.label, style("main", undefined, "left"));
    s.num(r++, 1, v, style("plain", NF.pct));
  }
  s.text(r, 0, "Values computed on the web with the assumptions at export time; they do not recalculate.", NOTE_STYLE);

  return s.toWs([62, ...flows.map(() => 14)], { rows: R_HDR + 1, cols: 1 });
}
