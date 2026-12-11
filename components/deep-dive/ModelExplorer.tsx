"use client";

import React, { useState, useEffect, useMemo } from "react";
import { usePhone } from "@/lib/useBreakpoint";
import * as XLSX from "xlsx-js-style";
import type {
  ModelHistoryPayload,
  ModelFinancialRow,
  ModelKpiRow,
} from "@/app/api/companies/[ticker]/model/route";
import { consensusScaleFactor } from "@/lib/consensusScale";
import { ccySuffix } from "@/lib/ccySuffix";
import { tickerPath } from "@/lib/issuer";
import { companyEffMarketCapDetailed, companyEv, companyEvEbitda, companyPe, type LiveQuote } from "@/lib/modelMultiples";
import ModelEstimateChart, { buildEstimateRows, buildRecommendationRows, type EstimateMetric, type EstimateRow } from "@/components/deep-dive/ModelEstimateChart";
import ModelActionBar from "@/components/deep-dive/ModelActionBar";
import ModelUpdateInfo from "@/components/deep-dive/ModelUpdateInfo";
import { readFxEop, fxRate, fmtFxRate, consensusFxRate } from "@/lib/analystFx";
import UpsidePill from "@/components/deep-dive/UpsidePill";
import ModelSummaryTable from "@/components/deep-dive/ModelSummaryTable";
import ReviseModelModal, { ReviseButton } from "@/components/deep-dive/ReviseModelModal";
import { exportRowsToPdf } from "@/lib/exportPdf";
import { webModelLink, isLocalModelLink } from "@/lib/modelLink";
import LocalLinkNote from "@/components/deep-dive/LocalLinkNote";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, TEXT, BORDER } from "@/lib/patriaTheme";
import { computeBands } from "@/lib/stats";
import { computeModelIrr, irrYears } from "@/lib/modelIrr";
import ModelIrrPanel, { type IrrInputs, type IrrDefaults } from "@/components/deep-dive/ModelIrrPanel";
import ModelDcfPanel, { runDcf, type DcfInputs, type DcfContext } from "@/components/deep-dive/ModelDcfPanel";
import { yearsUntilEnd } from "@/lib/modelDcf";
import { buildDcfSheet, buildIrrSheet } from "@/lib/valuationExportSheets";
import type { ValuationPoint } from "@/app/api/companies/[ticker]/route";

// ── Estimate-evolution chart metrics (Recommendation por defecto) ───────────────
// Orden de priorización del manual sobre fondo claro: dark-blue → blue → king-blue.
// "RECC" no pivotea por año: es el target price a lo largo de las revisiones, con
// cada punto pintado según la recomendación vigente ese día.
const ESTIMATE_METRICS: EstimateMetric[] = [
  { key: "RECC",   label: "Recommendation", gradId: "me_recc", kind: "recommendation",
    colors: [PATRIA.darkBlue] },
  { key: "NI",     label: "Net Income", gradId: "me_ni",   colors: [PATRIA.darkBlue,  PATRIA.darkSkyBlue] },
  { key: "EBITDA", label: "EBITDA",     gradId: "me_ebd",  colors: [PATRIA.kingBlue,  PATRIA.skyBlue] },
  { key: "FCFE",   label: "FCFE",       gradId: "me_fcfe", colors: [PATRIA.turquoise, PATRIA.lightTurquoise] },
];

// ── Palette — Manual de Identidad PATRIA ───────────────────────────────────────
const C = {
  HDR:     PATRIA.darkBlue,           // Regla 1 — banda de título principal
  SEC_SUB: PATRIA.kingBlue,           // Regla 2 — subtítulo de sección
  IND:     PATRIA.kingBlue,           // Regla 5 — columna de indicadores sobre fondo claro
  HIST_BG: PATRIA.white,
  EST_BG:  "rgba(255,107,6,0.06)",    // años estimados: tinte naranja del manual
  DRV_BG:  "#F5F7FD",                 // filas derivadas: dark-blue al 3%
  CON_BG:  "rgba(255,107,6,0.06)",
  // Precio de mercado. Antes era lightTurquoise sólido (#B6FFE3): sobre una paleta
  // azul leía como un bloque de resaltador verdoso. Ahora sigue el idioma del resto
  // del archivo — tinte suave + acento turquesa que carga la señal — en vez de un
  // relleno saturado.
  LIVE_BG:  "rgba(70,232,224,0.16)",
  LIVE_TXT: PATRIA.darkBlue,
  LIVE_ACC: PATRIA.turquoise,
  BDR:     BORDER.base,
  BLUE:    PATRIA.blue,               // positivo / buy
  ACC:     PATRIA.kingBlue,           // botones y elementos interactivos
  RED:     PATRIA.pink,               // negativo / sell
  GREEN:   PATRIA.blue,               // positivo (el manual no incluye verde)
  TXT:     PATRIA.darkBlue,           // Regla 4
  TXT2:    TEXT.label,
  WHITE:   PATRIA.white,
};

// ── Math helpers ───────────────────────────────────────────────────────────────
const sdiv  = (a: number | null, b: number | null) => (!a || !b || b === 0 ? null : a / b);
const ssub  = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
const sadd  = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
const sgrow = (c: number | null, p: number | null) =>
  c === null || p === null || p === 0 ? null : c / p - 1;
const nopat = (ebit: number | null, tax: number | null) =>
  ebit === null || tax === null ? null : ebit * (1 - tax);

// ── Formatters ─────────────────────────────────────────────────────────────────
const fmtAbs = (v: number | null) => {
  if (v === null) return "—";
  const abs = Math.abs(v);
  // |v| < 10 → 2 decimales · 10–50 → 1 decimal · ≥50 → entero con miles.
  if (abs < 10) return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (abs < 50) return v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
};
const fmtPct = (v: number | null, plain = false) => {
  if (v === null) return "—";
  const p = v * 100;
  return plain ? p.toFixed(1) + "%" : (p >= 0 ? "+" : "") + p.toFixed(1) + "%";
};
const fmtMult = (v: number | null) => (v === null ? "—" : v.toFixed(1) + "x");
const fmtSmall = (v: number | null) =>
  v === null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ── Enriched year data ─────────────────────────────────────────────────────────
interface YearData extends ModelFinancialRow {
  isEst:        boolean;
  effPrice:     number | null;
  effMarketCap: number | null;
  priceIsLive:  boolean;   // true si effPrice viene de price_range_52w (año proyectado con precio vivo)
  mcapIsLive:   boolean;   // true si effMarketCap es el market cap de Bloomberg (has_series, dual-class)
}

function enrich(financials: ModelFinancialRow[], live: LiveQuote | null, hasSeries: boolean): YearData[] {
  const now = new Date().getFullYear();
  return financials.map(f => {
    const isEst = f.year >= now;
    // En años proyectados, si hay precio de mercado (price_range_52w) lo usamos en vez del precio
    // del modelo y recomputamos el market cap con él, para que TODOS los múltiplos derivados
    // (EV/EBITDA, P/E, P/BV, yields, upside…) queden calculados con el precio vivo.
    const priceIsLive = isEst && live !== null;
    const effPrice     = priceIsLive ? live.price : f.sharePrice;

    // Market cap en la escala de los financials: reglas (has_series → market cap de Bloomberg;
    // si no, precio vivo × acciones × fxEop en proyectados; market_cap del modelo en el resto)
    // viven en lib/modelMultiples, compartidas con la tabla Estimates para que los múltiplos
    // coincidan en ambas vistas.
    const mcap = companyEffMarketCapDetailed(f, priceIsLive ? live : null, hasSeries);

    return { ...f, isEst, effPrice, effMarketCap: mcap.value, priceIsLive, mcapIsLive: mcap.source === "live_mcap" };
  });
}

// ── Consensus types ────────────────────────────────────────────────────────────
export interface ConsensusPoint {
  date:   string;
  metric: string;
  period: string;
  value:  number;
}

// ── Row types ──────────────────────────────────────────────────────────────────
type Fmt = "abs" | "pct" | "pct_plain" | "mult" | "small";
type RowKind = "input" | "derived" | "consensus" | "vs_consensus";
// Peso visual de la fila (independiente de si el dato es input o derivado):
//   main  → concepto principal, negrita king-blue
//   sub   → ratio auxiliar, itálica gris sobre fondo tenue (márgenes, Var %, payout…)
//   plain → dato de referencia sin énfasis (precio, market cap, múltiplos)
type Look = "main" | "sub" | "plain";

interface RowSpec {
  key:       string;
  label:     string;
  kind:      RowKind;
  fmt:       Fmt;
  colorize?: boolean;
  indent?:   number;     // 0 = normal, 1 = one indent, 2 = double
  look?:     Look;       // default: derived → sub, resto → main
  detail?:   boolean;    // sólo visible con "Ver detalle"
  fn?:       (d: YearData, p: YearData | null) => number | null;
  bbgKeys?:  string[];
  modelFn?:  (d: YearData) => number | null;  // for vs_consensus: computes model side
}

function lookOf(row: RowSpec): Look | "vs" {
  if (row.kind === "vs_consensus") return "vs";
  return row.look ?? (row.kind === "derived" ? "sub" : "main");
}

interface Section {
  key:   string;
  title: string;
  rows:  RowSpec[];
}

// Consensus metric matchers (Bloomberg metric name → model field).
const REV_KEYS    = ["revenue", "revenues", "sales", "net revenues"];
const EBITDA_KEYS = ["ebitda"];
const NI_KEYS     = ["ni", "net income", "net profit", "netincome", "controlling"];

// ── Section definitions ────────────────────────────────────────────────────────
// Orden y nombres según la ficha del modelo. Las filas `detail` no forman parte de la
// ficha resumida: aparecen intercaladas en su lugar lógico al activar "Ver detalle".
const SECTIONS: Section[] = [
  // 1. INCOME STATEMENT
  {
    key: "is", title: "Income Statement",
    rows: [
      { key: "rev",      label: "Revenue ($)",              kind: "input",   fmt: "abs",       fn: d => d.revenue },
      { key: "ebit",     label: "EBIT ($)",                 kind: "input",   fmt: "abs",       detail: true, fn: d => d.ebit },
      { key: "ebit_mg",  label: "EBIT Mg",                  kind: "derived", fmt: "pct_plain", detail: true, indent: 1,
        fn: d => sdiv(d.ebit, d.revenue) },
      { key: "da",       label: "Depreciation & Amortization ($)",                  kind: "input",   fmt: "abs",       detail: true, fn: d => d.da },
      { key: "ebitda",   label: "EBITDA ($)",               kind: "input",   fmt: "abs",       fn: d => d.ebitda },
      { key: "ebitda_mg",label: "EBITDAMg",                 kind: "derived", fmt: "pct_plain", indent: 1,
        fn: d => sdiv(d.ebitda, d.revenue) },
      { key: "nfe",      label: "Net Fin. Expenses ($)",    kind: "input",   fmt: "abs",       look: "plain", fn: d => d.netFinExp },
      { key: "taxes",    label: "Taxes ($)",                kind: "input",   fmt: "abs",       detail: true, look: "plain", fn: d => d.taxes },
      { key: "ctrl_ni",  label: "Controlling Net Income ($)",kind: "input",  fmt: "abs",       fn: d => d.netIncome },
      { key: "eps",      label: "Earnings per Share ($)",                  kind: "input",   fmt: "small",     detail: true, look: "plain", fn: d => d.eps },
      { key: "shares",   label: "Shares Outstanding (mm)",            kind: "input",   fmt: "abs",       detail: true, look: "plain", fn: d => d.sharesOut },
      { key: "rev_g",    label: "Var % Revenues",           kind: "derived", fmt: "pct",       colorize: true,
        fn: (d,p) => sgrow(d.revenue, p?.revenue ?? null) },
      { key: "ebitda_g", label: "Var % EBITDA",             kind: "derived", fmt: "pct",       colorize: true,
        fn: (d,p) => sgrow(d.ebitda, p?.ebitda ?? null) },
      { key: "ni_g",     label: "Var % Net Income",         kind: "derived", fmt: "pct",       colorize: true,
        fn: (d,p) => sgrow(d.netIncome, p?.netIncome ?? null) },
    ],
  },

  // 2. BLOOMBERG CONSENSUS
  {
    key: "bbg", title: "Bloomberg Consensus",
    rows: [
      { key: "bbg_rev",     label: "Revenue ($) - Consensus",                kind: "consensus",    fmt: "abs",
        bbgKeys: REV_KEYS },
      { key: "bbg_rev_vs",  label: "vs Consensus (%)",                       kind: "vs_consensus", fmt: "pct", indent: 1, detail: true,
        bbgKeys: REV_KEYS,
        modelFn: d => d.revenue },
      { key: "bbg_ebitda",  label: "EBITDA ($) - Consensus",                 kind: "consensus",    fmt: "abs",
        bbgKeys: EBITDA_KEYS },
      { key: "bbg_eb_vs",   label: "vs Consensus (%)",                       kind: "vs_consensus", fmt: "pct", indent: 1, detail: true,
        bbgKeys: EBITDA_KEYS,
        modelFn: d => d.ebitda },
      { key: "bbg_ni",      label: "Controlling Net Income ($) - Consensus", kind: "consensus",    fmt: "abs",
        bbgKeys: NI_KEYS },
      { key: "bbg_ni_vs",   label: "vs Consensus (%)",                       kind: "vs_consensus", fmt: "pct", indent: 1, detail: true,
        bbgKeys: NI_KEYS,
        modelFn: d => d.netIncome },
    ],
  },

  // 3. BALANCE
  {
    key: "bs", title: "Balance",
    rows: [
      { key: "ppe",      label: "Property, Plant & Equipment ($)",    kind: "input",   fmt: "abs",  detail: true, fn: d => d.ppe },
      { key: "wk",       label: "Working Capital ($)",    kind: "input",   fmt: "abs",  detail: true, fn: d => d.workingCapital },
      { key: "wk_var",   label: "Working Capital Change ($)",                 kind: "derived", fmt: "abs",  detail: true, indent: 1,
        fn: (d,p) => ssub(d.workingCapital, p?.workingCapital ?? null) },
      { key: "min",      label: "Minorities ($)",          kind: "input",   fmt: "abs",  detail: true, fn: d => d.minorities },
      { key: "ctrl_eq",  label: "Controlling Equity ($)",  kind: "input",   fmt: "abs",  fn: d => d.controllingEq },
      { key: "tan_eq",   label: "Tangible Equity ($)",     kind: "input",   fmt: "abs",  detail: true, fn: d => d.tangibleEq },
      { key: "nd",       label: "Net Debt YE ($)",         kind: "input",   fmt: "abs",  fn: d => d.netDebt },
      { key: "nd_eb",    label: "Net debt / EBITDA",       kind: "derived", fmt: "mult", indent: 1,
        fn: d => sdiv(d.netDebt, d.ebitda) },
      { key: "roe",      label: "ROE (Net Income / Equity)",            kind: "derived", fmt: "pct_plain", look: "main",
        fn: (d,p) => sdiv(d.netIncome, p?.controllingEq ?? null) },
      { key: "roe_tan",  label: "ROE* (Net Income / Tangible Equity)",     kind: "derived", fmt: "pct_plain", look: "main", detail: true,
        fn: (d,p) => sdiv(d.netIncome, p?.tangibleEq ?? null) },
      { key: "roic",     label: "ROIC (NOPAT / Net Debt + Minorities + Equity)",      kind: "derived", fmt: "pct_plain", look: "main",
        fn: (d,p) => {
          if (!p) return null;
          const np = nopat(d.ebit, d.taxRate);
          const ic = p.netDebt !== null && p.minorities !== null && p.controllingEq !== null
            ? p.netDebt + p.minorities + p.controllingEq : null;
          return sdiv(np, ic);
        } },
      { key: "roic_tan", label: "ROIC** (NOPAT / Net Debt + Minorities + Tangible Equity)", kind: "derived", fmt: "pct_plain", look: "main", detail: true,
        fn: (d,p) => {
          if (!p) return null;
          const np = nopat(d.ebit, d.taxRate);
          const ic = p.netDebt !== null && p.minorities !== null && p.tangibleEq !== null
            ? p.netDebt + p.minorities + p.tangibleEq : null;
          return sdiv(np, ic);
        } },
      { key: "roic_op",  label: "ROIC* (NOPAT / Working Capital + Property, Plant & Equipment)",   kind: "derived", fmt: "pct_plain", look: "main", detail: true,
        fn: (d,p) => {
          if (!p) return null;
          const np = nopat(d.ebit, d.taxRate);
          const ic = p.workingCapital !== null && p.ppe !== null
            ? p.workingCapital + p.ppe : null;
          return sdiv(np, ic);
        } },
      { key: "taxrate",  label: "Tax Rate for NOPAT / ROIC (%)",  kind: "input",   fmt: "pct_plain", look: "plain", detail: true,
        fn: d => d.taxRate },
    ],
  },

  // 4. CASH FLOW
  {
    key: "cf", title: "Cash Flow",
    rows: [
      { key: "fcf",        label: "FCF ($): CFO-CFI", kind: "input",   fmt: "abs",
        fn: d => d.fcf },
      { key: "fcfe",       label: "FCFE ($): FCF-CFF ex Divs/I", kind: "input",   fmt: "abs",
        fn: d => d.fcfe },
      { key: "div_bb",     label: "Dividend + Buyback",           kind: "derived", fmt: "abs",       look: "main",
        fn: d => sadd(d.dividend, d.buybacks) },
      { key: "div",        label: "Dividend ($) - negative",      kind: "input",   fmt: "abs",       indent: 1,
        fn: d => d.dividend },
      { key: "payout_r",   label: "Payout - positive",            kind: "derived", fmt: "pct_plain", indent: 2,
        fn: (d, p) =>
          d.dividend !== null && p?.netIncome
            ? Math.abs(d.dividend) / p.netIncome : null },
      { key: "dps",        label: "Dividend per Share ($) - negative",           kind: "input",   fmt: "small",     indent: 1, look: "plain", detail: true,
        fn: d => d.dps },
      { key: "buybacks",   label: "Buybacks ($) - negative",      kind: "input",   fmt: "abs",       indent: 1,
        fn: d => d.buybacks },
      { key: "capex",      label: "Capex ($)",                    kind: "input",   fmt: "abs",
        fn: d => d.capex },
      { key: "capex_rev",  label: "% Revenues",                   kind: "derived", fmt: "pct_plain", indent: 1,
        fn: d => d.capex !== null ? sdiv(Math.abs(d.capex), d.revenue) : null },
      { key: "asset_s",    label: "Asset Sales ($)",              kind: "input",   fmt: "abs",
        fn: d => d.assetSales },
    ],
  },

  // 5. MARKET MULTIPLES
  {
    key: "mm", title: "Market Multiples",
    rows: [
      { key: "price",    label: "Share Price ($) - LCCY",      kind: "input",   fmt: "small", look: "plain",
        fn: d => d.effPrice },
      { key: "mktcap",   label: "Market Cap ($) - LCCY",       kind: "input",   fmt: "abs",   look: "plain",
        fn: d => d.effMarketCap },
      { key: "ev",       label: "EV",                           kind: "derived", fmt: "abs",   look: "plain",
        fn: d => companyEv(d.effMarketCap, d.netDebt) },
      { key: "ev_eb",    label: "EV/EBITDA",                    kind: "derived", fmt: "mult",  look: "plain",
        fn: d => companyEvEbitda(d.effMarketCap, d.netDebt, d.ebitda) },
      { key: "pe",       label: "P/E",                          kind: "derived", fmt: "mult",  look: "plain",
        fn: d => companyPe(d.effMarketCap, d.netIncome) },
      { key: "pbv",      label: "P/BV",                         kind: "derived", fmt: "mult",  look: "plain",
        fn: d => sdiv(d.effMarketCap, d.controllingEq) },
      { key: "fcf_yield",  label: "FCF Yield (%)",                kind: "derived", fmt: "pct", colorize: true, look: "main",
        fn: d => sdiv(d.fcf, d.effMarketCap) },
      { key: "fcfe_yield", label: "FCFE Yield (%)",               kind: "derived", fmt: "pct", colorize: true, look: "main",
        fn: d => sdiv(d.fcfe, d.effMarketCap) },
      { key: "tot_yield",  label: "Dividend + Buyback Yield (%)", kind: "derived", fmt: "pct", colorize: true, look: "main",
        fn: d => {
          const tot = sadd(d.dividend, d.buybacks);
          return tot !== null && d.effMarketCap ? Math.abs(tot) / d.effMarketCap : null;
        } },
      { key: "div_yield",  label: "Dividend Yield (%)",           kind: "derived", fmt: "pct", colorize: true, look: "plain", indent: 1,
        fn: d => d.dividend !== null && d.effMarketCap
          ? Math.abs(d.dividend) / d.effMarketCap : null },
      { key: "bb_yield",   label: "Buybacks Yield (%)",           kind: "derived", fmt: "pct", colorize: true, look: "plain", indent: 1,
        fn: d => d.buybacks !== null && d.effMarketCap
          ? Math.abs(d.buybacks) / d.effMarketCap : null },
    ],
  },
];

// Ventana resumida: los 3 últimos años reales + los 3 primeros proyectados. Se recalcula
// con el año calendario (mismo corte que `isEst`), así en 2027 el 2026 pasa a historia y
// entra el 2029 sin tocar nada — si el modelo aún no trae ese año, muestra los que haya.
const HIST_YEARS = 3;
const EST_YEARS  = 3;
function compactYears(years: number[], now: number): number[] {
  return [
    ...years.filter(y => y <  now).slice(-HIST_YEARS),
    ...years.filter(y => y >= now).slice(0, EST_YEARS),
  ];
}

// ── Cell renderer ──────────────────────────────────────────────────────────────
function renderCell(value: number | null, fmt: Fmt, colorize: boolean) {
  if (value === null) return { text: "—", color: "rgba(13,13,56,0.45)" };
  let text: string;
  let color: string = C.TXT;
  switch (fmt) {
    case "abs":       text = fmtAbs(value);       break;
    case "pct":       text = fmtPct(value, false);
      if (colorize) color = value > 0.0005 ? C.BLUE : value < -0.0005 ? C.RED : C.TXT2;
      break;
    case "pct_plain": text = fmtPct(value, true);  break;
    case "mult":      text = fmtMult(value);       break;
    case "small":     text = fmtSmall(value);      break;
  }
  return { text, color };
}

function vsConStyle(v: number | null): React.CSSProperties {
  if (v === null) return { color: "rgba(13,13,56,0.45)" };
  if (v > 0.001)  return { background: "rgba(0,30,175,0.12)",  color: C.GREEN, fontWeight: 700 };
  if (v < -0.001) return { background: "rgba(248,72,94,0.12)",  color: C.RED,   fontWeight: 700 };
  return { color: C.TXT2 };
}

// ── Recommendation badge ───────────────────────────────────────────────────────
function ReccBadge({ recc }: { recc: string | null }) {
  if (!recc) return <span style={{ color: C.TXT2, fontSize: 12 }}>—</span>;
  const u = recc.toUpperCase();
  const isBuy  = u.includes("BUY") || u === "OW";
  const isSell = u.includes("SELL") || u === "UW";
  const color  = isBuy ? C.BLUE : isSell ? C.RED : C.TXT2;
  const bg     = isBuy ? "rgba(32,68,220,0.10)" : isSell ? "rgba(248,72,94,0.10)" : "rgba(13,13,56,0.10)";
  const bdr    = isBuy ? "rgba(32,68,220,0.30)" : isSell ? "rgba(248,72,94,0.30)" : "rgba(13,13,56,0.25)";
  return (
    <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.06em",
      padding: "2px 10px", borderRadius: 4, background: bg, color, border: `1px solid ${bdr}` }}>
      {u}
    </span>
  );
}

// ── KPI section helpers ────────────────────────────────────────────────────────
interface KpiSection {
  sectionName: string;
  kpis: { kpiName: string; kpiOrder: number; byYear: Map<number, number | null> }[];
}

// Indexado por kpiOrder (NO por kpiName): dentro de una misma sección la planilla
// repite nombres — CCU tiene tres "Var %" en Chile (volumen, revenue y EBITDA, en
// kpi_order 3, 5 y 7). Agrupar por nombre los fusionaba en una sola fila que además
// mostraba los valores del último, o sea el dato equivocado en la posición equivocada.
function buildKpiSections(kpis: ModelKpiRow[]): KpiSection[] {
  // `kpis` llega en orden de inserción (≈ planilla); el Map preserva el orden de
  // primer-encuentro de cada sección, así respetamos el orden de origen.
  const sectionMap = new Map<string, Map<number, { kpiName: string; order: number; byYear: Map<number, number | null> }>>();

  for (const k of kpis) {
    if (!sectionMap.has(k.sectionName)) sectionMap.set(k.sectionName, new Map());
    const sec = sectionMap.get(k.sectionName)!;
    if (!sec.has(k.kpiOrder)) sec.set(k.kpiOrder, { kpiName: k.kpiName, order: k.kpiOrder, byYear: new Map() });
    sec.get(k.kpiOrder)!.byYear.set(k.year, k.value);
  }

  return Array.from(sectionMap.entries())
    .map(([sectionName, kpiMap]) => ({
      sectionName,
      kpis: Array.from(kpiMap.values())
        .sort((a, b) => a.order - b.order)
        .map(({ kpiName, order, byYear }) => ({ kpiName, kpiOrder: order, byYear })),
    }));
}

// ── Main component ─────────────────────────────────────────────────────────────
interface ModelExplorerProps {
  ticker:              string;
  consensusEstimates?: ConsensusPoint[];
  /** Serie de valuation_history: da el P/E de salida sugerido (mediana 5 años del P/E Fwd). */
  valuationHistory?:   ValuationPoint[];
}

// Supuestos por defecto de la TIR que no salen de datos.
const IRR_DEFAULT_HORIZON = 3;
const IRR_DEFAULT_KE      = 0.10;
const IRR_DEFAULT_PE_STEP = 2;
const IRR_FALLBACK_PE     = 10;

// Supuestos por defecto del DCF (FCFF a WACC).
const DCF_DEFAULT_WACC   = 0.10;
const DCF_DEFAULT_GROWTH = 0.03;
const DCF_DEFAULT_STEP   = 0.005;

// Mediana del P/E Fwd de los últimos 5 años (desde la última fecha con dato).
function peMedian5y(points: ValuationPoint[]): number | null {
  const last = points.at(-1)?.date;
  if (!last) return null;
  const cutoff = new Date(last + "T12:00:00");
  cutoff.setFullYear(cutoff.getFullYear() - 5);
  const vals = points
    .filter(p => new Date(p.date + "T12:00:00") >= cutoff)
    .map(p => p.peFwd)
    .filter((v): v is number => v != null && isFinite(v) && v > 0);
  return vals.length ? computeBands(vals).median : null;
}

export default function ModelExplorer({ ticker, consensusEstimates = [], valuationHistory = [] }: ModelExplorerProps) {
  // Teléfono: la columna de indicadores baja de 300 a 140px (las etiquetas se parten en
  // dos líneas) y los años a 72px — en 390px entran tres años en vez de uno.
  const isPhone = usePhone();
  const [history,      setHistory]      = useState<ModelHistoryPayload | null>(null);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [deleting,     setDeleting]     = useState(false);
  const [showDetail,   setShowDetail]   = useState(false);
  const [showIrr,      setShowIrr]      = useState(false);
  // Sólo lo que el usuario editó; el resto sale de los defaults calculados.
  const [irrEdits,     setIrrEdits]     = useState<Partial<IrrInputs>>({});
  const [showDcf,      setShowDcf]      = useState(false);
  const [dcfEdits,     setDcfEdits]     = useState<Partial<DcfInputs>>({});
  const [revising,     setRevising]     = useState(false);
  // Se incrementa tras una revisión manual para volver a pedir el historial.
  const [reloadKey,    setReloadKey]    = useState(0);
  const isAdmin = useIsAdmin();

  useEffect(() => {
    if (!ticker) return;
    setLoading(true);
    setError(null);
    setHistory(null);
    setSelectedDate("");
    setIrrEdits({});
    setDcfEdits({});

    fetch(`/api/companies/${tickerPath(ticker)}/model`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: ModelHistoryPayload) => {
        setHistory(d);
        setSelectedDate(d.snapshots[0]?.header.updateDate ?? "");
      })
      .catch(e => setError(String(e)))
      .finally(() => setLoading(false));
  }, [ticker, reloadKey]);

  const snapshot = useMemo(
    () => history?.snapshots.find(s => s.header.updateDate === selectedDate) ?? history?.snapshots[0] ?? null,
    [history, selectedDate],
  );

  const enriched = useMemo(() => {
    if (!snapshot) return [];
    const lp = history?.livePrice ?? null;
    const live: LiveQuote | null = lp ? { price: lp.value, marketCap: lp.marketCap ?? null } : null;
    return enrich(snapshot.financials, live, snapshot.header.hasSeries);
  }, [snapshot, history]);

  const byYear = useMemo(() => {
    const m = new Map<number, YearData>();
    for (const d of enriched) m.set(d.year, d);
    return m;
  }, [enriched]);

  const years = useMemo(() => enriched.map(d => d.year), [enriched]);

  const kpiSections = useMemo(
    () => buildKpiSections(snapshot?.kpis ?? []),
    [snapshot],
  );

  // Estimate evolution: how the analyst's projections for the current + next year
  // moved across every published revision (oldest → newest).
  const estimate = useMemo(() => {
    const snaps = history?.snapshots ?? [];
    const cy = new Date().getFullYear();
    const yrs = [cy, cy + 1];
    const rowsByMetric: Record<string, EstimateRow[]> = {
      RECC:   buildRecommendationRows(snaps),
      NI:     buildEstimateRows(snaps, yrs, (r) => r.netIncome),
      EBITDA: buildEstimateRows(snaps, yrs, (r) => r.ebitda),
      FCFE:   buildEstimateRows(snaps, yrs, (r) => r.fcfe),
    };
    return { rowsByMetric, years: yrs.map(String) };
  }, [history]);

  // Latest consensus value per (metric, period)
  const latestConsensus = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const c of consensusEstimates) {
      if (!map.has(c.metric)) map.set(c.metric, new Map());
      map.get(c.metric)!.set(c.period, c.value);
    }
    return map;
  }, [consensusEstimates]);

  // Raw consensus value (sin escalar) para una métrica/año.
  const rawCon = (keys: string[], year: number): number | null => {
    const period = String(year);
    for (const [dbMetric, periods] of latestConsensus) {
      const lc = dbMetric.toLowerCase();
      if (keys.some(k => lc === k || lc.replace(/_/g, "") === k.replace(/\s/g, ""))) {
        const v = periods.get(period);
        return v != null ? v : null;
      }
    }
    return null;
  };

  // consensus_estimates llega en escala inconsistente por ticker (1× o 1000× el modelo).
  // Detectamos el factor potencia-de-1000 comparando consenso crudo vs modelo; fallback 1000
  // preserva el comportamiento histórico (÷1000) cuando no hay overlap para detectar.
  const scaleFactor = useMemo(() => {
    const model: (number | null)[] = [];
    const cons:  (number | null)[] = [];
    const add = (keys: string[], modelOf: (d: YearData) => number | null) => {
      for (const d of enriched) { model.push(modelOf(d)); cons.push(rawCon(keys, d.year)); }
    };
    // Modelo convertido a la moneda del consenso (× fxConsensus) antes de detectar la escala,
    // para que el detector mida sólo diferencia de escala (mn/000mn) y no de divisa.
    add(NI_KEYS,     d => d.netIncome != null ? d.netIncome * (d.fxConsensus ?? 1) : null);
    add(REV_KEYS,    d => d.revenue   != null ? d.revenue   * (d.fxConsensus ?? 1) : null);
    add(EBITDA_KEYS, d => d.ebitda    != null ? d.ebitda    * (d.fxConsensus ?? 1) : null);
    return consensusScaleFactor(model, cons, 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enriched, latestConsensus]);

  const getConsensus = (keys: string[], year: number): number | null => {
    const v = rawCon(keys, year);
    return v != null ? v / scaleFactor : null;
  };

  // Initial recommendation price = precio del modelo al recomendar (último sharePrice del
  // analista, típicamente en el último año con dato real). NO usa el precio vivo.
  const initialPrice = useMemo(
    () => enriched.filter(d => d.isEst && d.sharePrice !== null).at(-1)?.sharePrice
       ?? enriched.filter(d => d.sharePrice !== null).at(-1)?.sharePrice
       ?? null,
    [enriched],
  );

  // ── TIR implícita ───────────────────────────────────────────────────────────
  // Años proyectados utilizables (consecutivos con Net Income) desde el primero.
  const irrYearsData = useMemo(
    () => irrYears(enriched.filter(d => d.isEst).map(d => ({
      year: d.year, effMarketCap: d.effMarketCap, exitBase: d.netIncome,
      dividend: d.dividend, buybacks: d.buybacks,
    }))),
    [enriched],
  );
  // Precio que hay detrás del market cap de entrada (vivo si hay, si no el del modelo):
  // el precio de entrada editable re-escala ese market cap por la razón de precios.
  const irrRefPrice = enriched.find(d => d.year === irrYearsData[0]?.year)?.effPrice ?? null;

  const irrDefaults = useMemo<IrrDefaults>(() => {
    const med = peMedian5y(valuationHistory);
    const first = enriched.find(d => d.year === irrYearsData[0]?.year);
    const modelPe = first ? companyPe(first.effMarketCap, first.netIncome) : null;
    const [exitPe, exitPeSource] =
      med !== null                    ? [med,     `5Y median fwd P/E ${med.toFixed(1)}x`] :
      modelPe !== null && modelPe > 0 ? [modelPe, `model's current P/E ${modelPe.toFixed(1)}x (no history)`] :
                                        [IRR_FALLBACK_PE, `${IRR_FALLBACK_PE}x (no history)`];
    return {
      exitPe, exitPeSource,
      sustRoe: 0, roeSource: "",            // sólo aplica a bancos (modo pbv)
      entryPrice: irrRefPrice,
      entryLabel: first?.priceIsLive ? "Market" : "Model",
    };
  }, [valuationHistory, enriched, irrYearsData, irrRefPrice]);

  const irrInputs: IrrInputs = {
    horizon:         Math.min(IRR_DEFAULT_HORIZON, Math.max(1, irrYearsData.length)),
    exitPe:          irrDefaults.exitPe,
    sustRoe:         0,
    growth:          0,
    entryPrice:      irrDefaults.entryPrice,
    includeBuybacks: true,
    ke:              IRR_DEFAULT_KE,
    peStep:          IRR_DEFAULT_PE_STEP,
    roeStep:         0,
    divOverrides:    {},
    baseOverrides:   {},
    ...irrEdits,
  };
  const irrAsOf   = new Date();
  const irrResult = computeModelIrr(irrYearsData, {
    horizon:         irrInputs.horizon,
    exitMultiple:    irrInputs.exitPe,
    entryScale:      irrInputs.entryPrice !== null && irrRefPrice ? irrInputs.entryPrice / irrRefPrice : 1,
    includeBuybacks: irrInputs.includeBuybacks,
    asOf:            irrAsOf,
    divOverrides:    irrInputs.divOverrides,
    baseOverrides:   irrInputs.baseOverrides,
  });
  const irrHorizon = Math.min(irrInputs.horizon, irrYearsData.length);

  // ── DCF (FCFF desde el EBIT, a WACC) ────────────────────────────────────────
  // FCFF = EBIT × (1 − t) + D&A − Capex + Asset sales − Var WK en todos los años proyectados;
  // valorado a hoy, el puente usa deuda neta y minoritarios a la fecha (ver runDcf).
  const dcfCtx = useMemo<DcfContext>(() => {
    const first = enriched.find(d => d.isEst);
    const at    = (y: number) => byYear.get(y) ?? null;
    const asOf  = new Date();
    // Cómo se arma el market cap de referencia (sólo para mostrarlo): precio × acciones × FX.
    // Dual-class (has_series) usa el market cap de Bloomberg: ahí no aplica.
    const fx = first && !first.mcapIsLive
      ? fxRate(first.fxEop, snapshot?.header.currency ?? null, history?.listingCurrency ?? null) : null;
    return {
      currentYear: asOf.getFullYear(),
      asOf,
      fcffSeries:  enriched.map(d => ({
        year: d.year, isEst: d.isEst, revenue: d.revenue, ebit: d.ebit, taxRate: d.taxRate,
        da: d.da, capex: d.capex, assetSales: d.assetSales, wc: d.workingCapital, netDebt: d.netDebt,
      })),
      terminalFor:    (_g, lastFlow) => lastFlow,
      terminalSource: "FCFF of the last projected year",
      bridgeFor: (y) => [
        { key: "netDebt",    label: "Net debt",   value: at(y)?.netDebt ?? null },
        { key: "minorities", label: "Minorities", value: at(y)?.minorities ?? null },
      ],
      refMcap:  first?.effMarketCap ?? null,
      refPrice: first?.effPrice ?? null,
      shares:   first && !first.mcapIsLive ? first.sharesOut : null,
      fxText:   fx ? `${fmtFxRate(fx.rate)} ${fx.pair}` : null,
    };
  }, [enriched, byYear, snapshot, history]);
  const dcfInputs: DcfInputs = {
    rate:            DCF_DEFAULT_WACC,
    growth:          DCF_DEFAULT_GROWTH,
    rateStep:        DCF_DEFAULT_STEP,
    growthStep:      DCF_DEFAULT_STEP,
    // Por defecto entra lo que queda del año en curso sólo si queda más de la mitad (marzo sí,
    // diciembre no). Se evalúa con la fecha de hoy, así se actualiza solo al cambiar el año.
    includeCurrent:  yearsUntilEnd(dcfCtx.currentYear, dcfCtx.asOf) > 0.5,
    flowOverrides:   {},
    fcffOverrides:   {},
    terminalFlow:    null,
    bridgeOverrides: {},
    ...dcfEdits,
  };
  const dcfResult = runDcf(dcfCtx, dcfInputs);

  // ── Loading / error states ─────────────────────────────────────────────────
  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "80px 0", gap: 10 }}>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        <div style={{ width: 20, height: 20, borderRadius: "50%",
          border: `2px solid rgba(32,68,220,0.18)`, borderTopColor: C.BLUE,
          animation: "spin 0.8s linear infinite" }} />
        <span style={{ fontSize: 12, color: C.TXT2, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>Loading model…</span>
      </div>
    );
  }
  if (error) return (
    <div style={{ textAlign: "center", padding: "60px 0", color: C.RED, fontSize: 13 }}>Error: {error}</div>
  );
  if (!snapshot) return (
    <div style={{ textAlign: "center", padding: "80px 0", color: C.TXT2, fontSize: 13 }}>
      <div style={{ fontSize: 32, marginBottom: 12, opacity: 0.25 }}>📊</div>
      No analyst model available for this company.
    </div>
  );

  const { header }  = snapshot;
  const snapshots   = history!.snapshots;
  const livePrice   = history!.livePrice;   // precio de mercado usado en años proyectados
  const currentPrice = livePrice?.value ?? null;   // precio de mercado actual (el resaltado en verde)
  // Dos upsides para ver el cambio: al recomendar (vs precio del modelo) y hoy (vs precio de mercado).
  const upsideInitial = header.tp && initialPrice ? header.tp / initialPrice - 1 : null;
  const upsideCurrent = header.tp && currentPrice ? header.tp / currentPrice - 1 : null;
  const isLatest    = selectedDate === snapshots[0]?.header.updateDate;
  const now         = new Date().getFullYear();

  // Vista: resumida (ficha, 3A + 3E) o detalle (todas las filas y todos los años).
  // El export a Excel/PDF siempre sale completo.
  const viewYears  = showDetail ? years : compactYears(years, now);
  const firstEst   = viewYears.find(y => y >= now);
  const viewRows   = (s: Section) => s.rows.filter(r => showDetail || !r.detail);
  // Separador más marcado entre el último año real y el primero proyectado.
  const colBorder  = (yr: number) => yr === firstEst ? `2px solid ${C.HDR}` : `1px solid ${C.BDR}`;

  // ── Shared cell geometry ───────────────────────────────────────────────────
  const MONO: React.CSSProperties = { fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" };
  const LABEL_W = isPhone ? 140 : 300;
  const labelSticky: React.CSSProperties = {
    position: "sticky", left: 0, zIndex: 1,
    width: LABEL_W, minWidth: LABEL_W, maxWidth: LABEL_W,
    borderRight: `1px solid ${C.BDR}`,
    whiteSpace: "normal", lineHeight: 1.3,
  };
  const yearColW: React.CSSProperties = isPhone ? { minWidth: 72, width: 72 } : { minWidth: 90, width: 90 };
  const CELL_PAD = "5px 8px";

  // Tooltip de la fila FX EOP: si es tipo de cambio o sólo escala (año en curso).
  const fxNow = readFxEop(byYear.get(now)?.fxEop ?? null, header.currency, history!.listingCurrency);
  const fxEopTitle = `Model fx_eop: converts price × shares (listing currency${history!.listingCurrency ? ` ${history!.listingCurrency}` : ""}) `
    + `into the model's currency/scale. Drives market cap, multiples, IRR and DCF.\n${now}E: ${fxNow.text}. ${fxNow.detail}`;
  // FX por año, sólo cuando es un tipo de cambio de verdad (las escalas 0.001 no se muestran).
  const fxOf = (yr: number) => fxRate(byYear.get(yr)?.fxEop ?? null, header.currency, history!.listingCurrency);
  const fxPair = viewYears.map(fxOf).find(r => r !== null)?.pair ?? null;
  const showConsFx = viewYears.some(yr => consensusFxRate(byYear.get(yr)?.fxConsensus ?? null) !== null);
  // Resumen: acciones y FX del año en curso (o el primero proyectado).
  const summaryRow    = byYear.get(now) ?? enriched.find(d => d.isEst) ?? null;
  const summaryShares = summaryRow?.sharesOut ?? null;
  const summaryFxRate = fxRate(summaryRow?.fxEop ?? null, header.currency, history!.listingCurrency);
  const summaryFx = summaryFxRate
    ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtFxRate(summaryFxRate.rate)} <span style={{ fontWeight: 500, color: C.TXT2 }}>{summaryFxRate.pair}</span></span>
    : <span style={{ color: C.TXT2 }}>{readFxEop(summaryRow?.fxEop ?? null, header.currency, history!.listingCurrency).text}</span>;

  // ── Format update date for display ────────────────────────────────────────
  function fmtDate(iso: string) {
    const [y, m, d] = iso.split("-");
    return `${d}-${m}-${y}`;
  }

  // ── Delete version (admin) ─────────────────────────────────────────────────
  async function handleDeleteVersion() {
    if (!history || !selectedDate) return;
    if (!window.confirm(
      `Delete the model version from ${fmtDate(selectedDate)} for ${header.ticker}? This cannot be undone.`
    )) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/companies/${tickerPath(ticker)}/model?updateDate=${selectedDate}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? `HTTP ${res.status}`);
      }
      const remaining = history.snapshots.filter(s => s.header.updateDate !== selectedDate);
      setHistory({ ...history, snapshots: remaining });
      setSelectedDate(remaining[0]?.header.updateDate ?? "");
    } catch (e) {
      alert(`Error al eliminar la versión: ${String(e)}`);
    } finally {
      setDeleting(false);
    }
  }

  // ── Excel / PDF export ────────────────────────────────────────────────────
  // Las dos salidas comparten la misma grilla de celdas (texto ya formateado); el PDF
  // sólo la re-empaqueta como una hoja plana al final, vía exportRowsToPdf.
  function exportToExcel(format: "xlsx" | "pdf" = "xlsx") {
    // ── Style helpers ──────────────────────────────────────────────────────
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type XCell = Record<string, any>;
    type XRow  = (XCell | null)[];

    // Excel no soporta alpha: los tonos atenuados van aplanados sobre blanco
    // (5A5A85 = patria-dark-blue al 62%, F5F7FD = al 3%, FFF4EC = patria-orange al 6%).
    const fill = (rgb: string) => ({ patternType: "solid", fgColor: { rgb } });
    const F_HDR    = fill("0D0D38");   // Regla 1 — dark-blue
    const F_SUB    = fill("2044DC");   // Regla 2 — king-blue
    const F_EST    = fill("FFF4EC");   // patria-orange ~6% sobre blanco
    const F_DRV    = fill("F5F7FD");   // patria-dark-blue ~3% sobre blanco
    const F_WHITE  = fill("FFFFFF");
    const F_GRAY   = fill("F5F7FD");
    const F_POS    = fill("B6FFE3");   // patria-light-turquoise
    const F_NEG    = fill("FF99AF");   // patria-light-pink
    // Excel no soporta alpha: E1FBFA es el turquesa al 16% ya compuesto sobre blanco,
    // el mismo tinte que en pantalla.
    const F_LIVE   = fill("E1FBFA");   // celdas de precio de mercado (price_range_52w)

    const bdr = (rgb = "9CA3AF") => ({
      top:    { style: "thin", color: { rgb } },
      bottom: { style: "thin", color: { rgb } },
      left:   { style: "thin", color: { rgb } },
      right:  { style: "thin", color: { rgb } },
    });

    function xc(v: string | number | null, s: object = {}): XCell {
      const val = v ?? "";
      return { v: val, t: typeof val === "number" ? "n" : "s", s };
    }

    // ── Build rows ─────────────────────────────────────────────────────────
    const rows: XRow[] = [];

    // Metadata block
    const metaItems: [string, string][] = [
      ["Ticker Bloomberg", header.ticker],
      ["Recommendation",   header.recc ?? "—"],
      ["Initial recommendation price", initialPrice !== null ? fmtSmall(initialPrice) : "—"],
      ["TP",               header.tp   !== null ? fmtSmall(header.tp)   : "—"],
      ["Upside (initial)", upsideInitial !== null ? fmtPct(upsideInitial) : "—"],
      ["Current price",    currentPrice !== null ? `${fmtSmall(currentPrice)}${livePrice ? `  ·  ${fmtDate(livePrice.date)}` : ""}` : "—"],
      ["Upside (current)", upsideCurrent !== null ? fmtPct(upsideCurrent) : "—"],
      ["Thesis",           header.thesis ?? "—"],
      ["Analyst",          header.analyst ?? "—"],
      ["Updated",          header.updateDate],
    ];
    for (const [lbl, val] of metaItems) {
      rows.push([
        xc(lbl, { font: { bold: true, sz: 10 }, fill: F_GRAY, alignment: { horizontal: "left" } }),
        xc(val, { font: { sz: 10 }, fill: F_GRAY, alignment: { horizontal: "left" } }),
        ...Array.from({ length: years.length - 1 }, () => xc("", { fill: F_GRAY })),
      ]);
    }

    // Blank separator
    rows.push(Array.from({ length: 1 + years.length }, () => null));

    // Year header row
    rows.push([
      xc(`CCY${ccySuffix(header.currency, header.unit)}`, {
        font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } },
        fill: F_HDR,
        alignment: { horizontal: "left", vertical: "center" },
      }),
      ...years.map(yr => {
        const isEst = yr >= now;
        return xc(`${yr}${isEst ? "E" : ""}`, {
          font: { bold: true, sz: 11, name: "Arial", color: { rgb: isEst ? "FFBB8D" : "FFFFFF" } },
          fill: F_HDR,
          alignment: { horizontal: "center", vertical: "center" },
        });
      }),
    ]);

    // Standard sections
    for (const section of SECTIONS) {
      rows.push([
        xc(section.title.toUpperCase(), {
          font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } },
          fill: F_HDR,
          alignment: { horizontal: "left" },
        }),
        ...Array.from({ length: years.length }, () => xc("", { fill: F_HDR })),
      ]);

      for (const row of section.rows) {
        const look        = lookOf(row);
        const isDerived   = look === "sub";
        const isPlain     = look === "plain";
        const isConsensus = row.kind === "consensus";
        const isVsCons    = look === "vs";
        const indent = "  ".repeat(row.indent ?? 0);

        rows.push([
          xc(`${indent}${row.label}`, {
            font: {
              bold:   !isDerived && !isVsCons && !isPlain,
              italic: isDerived,
              sz:     10,
              color:  { rgb: isDerived || isVsCons ? "5A5A85" : isPlain || isConsensus ? "0D0D38" : "2044DC" },
            },
            fill:      isDerived ? F_DRV : F_WHITE,
            alignment: { horizontal: "left" },
          }),
          ...years.map(yr => {
            const d    = byYear.get(yr)!;
            const prev = byYear.get(yr - 1) ?? null;
            const isEst = d.isEst;

            let text   = "—";
            let fColor = "0D0D38";
            let fFill  = isDerived ? F_DRV : isEst ? F_EST : F_WHITE;

            if (isVsCons && row.bbgKeys && row.modelFn) {
              const bbg     = getConsensus(row.bbgKeys, yr);
              const modelRaw = row.modelFn(d);
              const model   = modelRaw !== null ? modelRaw * (d.fxConsensus ?? 1) : null;
              if (bbg !== null && model !== null && bbg !== 0) {
                const v = (model - bbg) / Math.abs(bbg);
                text   = fmtPct(v, false);
                fColor = v > 0.001 ? "001EAF" : v < -0.001 ? "F8485E" : "0D0D38";
                fFill  = v > 0.001 ? F_POS : v < -0.001 ? F_NEG : F_WHITE;
              }
            } else if (isConsensus && row.bbgKeys) {
              const v = getConsensus(row.bbgKeys, yr);
              if (v !== null) text = fmtAbs(v);
              fFill = isEst ? F_EST : F_WHITE;
            } else if (row.fn) {
              const v = row.fn(d, prev);
              if (v !== null) {
                const r = renderCell(v, row.fmt, !!row.colorize);
                text = r.text;
                if (row.colorize) fColor = r.color === C.BLUE ? "001EAF" : r.color === C.RED ? "F8485E" : "0D0D38";
              }
              // Celda viva (precio en proyectados; market cap de Bloomberg con has_series) → resaltado.
              if ((row.key === "price" && d.priceIsLive) || (row.key === "mktcap" && d.mcapIsLive)) { fFill = F_LIVE; fColor = "0D0D38"; }
            }

            return xc(text, {
              font:      { name: "Arial", sz: 10, bold: !isDerived && !isVsCons && !isPlain, italic: isDerived, color: { rgb: fColor } },
              fill:      fFill,
              alignment: { horizontal: "center" },
              border:    bdr(),
            });
          }),
        ]);
      }
    }

    // KPI sections
    if (kpiSections.length > 0) {
      rows.push([
        xc("KPI", { font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } }, fill: F_HDR }),
        ...Array.from({ length: years.length }, () => xc("", { fill: F_HDR })),
      ]);

      for (const { sectionName, kpis } of kpiSections) {
        rows.push([
          xc(sectionName.toUpperCase(), {
            font: { bold: true, sz: 9, color: { rgb: "FFFFFF" } },
            fill: F_SUB,
          }),
          ...Array.from({ length: years.length }, () => xc("", { fill: F_SUB })),
        ]);

        for (const { kpiName, byYear: kByYear } of kpis) {
          const hasPct = kpiName.includes("%");   // sólo '%' → azul + porcentaje
          const fmt: Fmt = hasPct ? "pct_plain" : "abs";

          rows.push([
            xc(kpiName, { font: { bold: true, sz: 10, color: { rgb: hasPct ? "001EAF" : "0D0D38" } }, fill: hasPct ? F_DRV : F_WHITE, alignment: { horizontal: "left" } }),
            ...years.map(yr => {
              const v    = kByYear.get(yr) ?? null;
              const isEst = (byYear.get(yr)?.isEst) ?? false;
              const { text } = renderCell(v, fmt, false);
              return xc(text, {
                font:      { name: "Arial", sz: 10, bold: true, color: { rgb: hasPct ? "001EAF" : "0D0D38" } },
                fill:      hasPct ? F_DRV : isEst ? F_EST : F_WHITE,
                alignment: { horizontal: "center" },
                border:    bdr(),
              });
            }),
          ]);
        }
      }
    }

    const sheetName = header.ticker.replace(/[\\/:*?[\]]/g, "").slice(0, 31);
    const filename  = `${sheetName}_${header.updateDate}`;

    if (format === "pdf") {
      // Fila de años = primera después del bloque de metadata + separador.
      void exportRowsToPdf(rows, metaItems.length + 1, filename, header.ticker, metaItems);
      return;
    }

    // ── Write worksheet ────────────────────────────────────────────────────
    const ws: Record<string, unknown> = {};
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const cd = rows[r][c];
        if (cd !== null) ws[XLSX.utils.encode_cell({ r, c })] = cd;
      }
    }
    ws["!ref"]  = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: years.length } });
    ws["!cols"] = [{ wch: 55 }, ...years.map(() => ({ wch: 12 }))];
    ws["!views"] = [{ state: "frozen", xSplit: 1, ySplit: metaItems.length + 2 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    // Hojas de valoración (DCF y TIR) con los supuestos que hay en pantalla en este momento.
    const ccyLabel = ccySuffix(header.currency, header.unit);
    const title    = `${header.ticker} · model ${header.updateDate}`;
    if (dcfResult.flows.length > 0) {
      const steps   = [-2, -1, 0, 1, 2];
      const rates   = steps.map(k => dcfInputs.rate + k * dcfInputs.rateStep).filter(r => r > 0);
      const growths = steps.map(k => dcfInputs.growth + k * dcfInputs.growthStep);
      XLSX.utils.book_append_sheet(wb, buildDcfSheet({
        title, ccyLabel, mode: "fcff", asOf: dcfResult.asOf,
        rate: dcfInputs.rate, growth: dcfInputs.growth, includeCurrent: dcfResult.stubYear !== null,
        terminalOverride:  dcfInputs.terminalFlow,
        terminalSuggested: dcfCtx.terminalFor(dcfInputs.growth, dcfResult.flows.at(-1)?.fullFlow ?? 0),
        flows: dcfResult.flows, lines: dcfResult.lines,
        bridge: dcfResult.bridgeItems.map(b => ({ label: b.label, value: dcfInputs.bridgeOverrides[b.key] ?? b.value ?? 0 })),
        refMcap: dcfCtx.refMcap, refPrice: dcfCtx.refPrice,
        tv: dcfResult.tv, pvTv: dcfResult.pvTv, pvFlows: dcfResult.pvFlows, ev: dcfResult.ev,
        equity: dcfResult.equity, price: dcfResult.price, upside: dcfResult.upside,
        sens: { rates, growths, prices: rates.map(r => growths.map(g => r > g ? runDcf(dcfCtx, dcfInputs, r, g).price : null)) },
      }), "DCF");
    }
    if (irrResult.flows.length > 1) {
      XLSX.utils.book_append_sheet(wb, buildIrrSheet({
        title, ccyLabel, mode: "pe", baseLabel: "Net Income", asOf: irrAsOf,
        result: irrResult, years: irrYearsData, horizon: irrInputs.horizon,
        entryPrice: irrInputs.entryPrice, refPrice: irrRefPrice,
        entryScale: irrInputs.entryPrice !== null && irrRefPrice ? irrInputs.entryPrice / irrRefPrice : 1,
        includeBuybacks: irrInputs.includeBuybacks, ke: irrInputs.ke,
        exitPe: irrInputs.exitPe, sustRoe: 0, growth: 0,
        divOverrides: irrInputs.divOverrides, baseOverrides: irrInputs.baseOverrides,
        sensRows: [-2, -1, 0, 1, 2]
          .map(k => irrInputs.exitPe + k * irrInputs.peStep)
          .filter(pe => pe > 0)
          .map(pe => ({ label: `${pe.toFixed(1)}x`, mult: pe })),
      }), "IRR");
    }
    XLSX.writeFile(wb, `${filename}.xlsx`);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "0 6px" }}>

      {/* ── TOP PANEL: Info + actions (left half) · Estimate chart (right half) ── */}
      <div className="g-stack-md" style={{
        display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)",
        gap: 16, alignItems: "stretch",
        padding: "12px 16px",
        background: "#F5F7FD",
        border: `1px solid ${C.BDR}`,
        borderRadius: 10,
      }}>

        {/* ── Left half: model info table + actions ── */}
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
        <ModelSummaryTable groups={[
          { title: "Recommendation", rows: [
              { label: "Ticker",          value: <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{header.ticker}</span> },
              { label: "Recommendation",  value: <ReccBadge recc={header.recc} /> },
              { label: "Target price",    value: header.tp !== null
                  ? <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtSmall(header.tp)}</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Analyst",         value: <span style={{ color: C.TXT, fontWeight: 600 }}>{header.analyst ?? "—"}</span> },
          ] },
          { title: "Price & upside to TP", rows: [
              { label: "Current price",   value: currentPrice !== null
                  ? <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6 }}>
                      <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtSmall(currentPrice)}</span>
                      {livePrice && <span style={{ fontSize: 10, color: C.TXT2, ...MONO }}>{fmtDate(livePrice.date)}</span>}
                    </span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Upside today",    value: <UpsidePill value={upsideCurrent} /> },
              { label: "Price at recommendation", value: initialPrice !== null
                  ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtSmall(initialPrice)}</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Upside at recommendation", value: <UpsidePill value={upsideInitial} /> },
          ] },
          { title: "Valuation", rows: [
              { label: "DCF value",       value: dcfResult.price !== null
                  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtSmall(dcfResult.price)}</span>
                      <UpsidePill value={dcfResult.upside} />
                      <span style={{ fontSize: 10.5, color: C.TXT2, ...MONO }}>
                        WACC {(dcfInputs.rate * 100).toFixed(1)}% · g {(dcfInputs.growth * 100).toFixed(1)}%
                      </span>
                    </span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Shares outstanding", value: summaryShares !== null
                  ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtAbs(summaryShares)} mn</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "FX (analyst)",    title: fxEopTitle, value: summaryFx },
          ] },
          { title: "Model", rows: [
              { label: "Thesis",          value: header.thesis
                  ? <span style={{ color: C.TXT, fontStyle: "italic" }}>{header.thesis}</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Link to model",   value: webModelLink(header.link)
                  ? <a href={webModelLink(header.link)!} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
                      <span style={{
                        display: "inline-flex", alignItems: "center", gap: 5,
                        padding: "3px 12px", borderRadius: 5, cursor: "pointer",
                        background: C.BLUE, color: C.WHITE,
                        fontWeight: 700, fontSize: 11, letterSpacing: "0.02em",
                      }}>
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
                          <path d="M7 2h3v3M10 2L5 7M3 4H2a1 1 0 00-1 1v5a1 1 0 001 1h5a1 1 0 001-1V9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                        View Model
                      </span>
                    </a>
                  : isLocalModelLink(header.link)
                  ? <LocalLinkNote path={header.link!} />
                  : <span style={{ color: C.TXT2 }}>—</span> },
          ] },
        ]} />
        {/* Sólo sobre la última versión: la revisión copia sus estimaciones. */}
        {isLatest && <ReviseButton onClick={() => setRevising(true)} />}
        </div>

        {/* ── Right half: estimate evolution chart ── */}
        <div style={{ minWidth: 0, borderLeft: `1px solid ${C.BDR}`, paddingLeft: 16, height: 250 }}>
          <ModelEstimateChart
            metrics={ESTIMATE_METRICS}
            rowsByMetric={estimate.rowsByMetric}
            years={estimate.years}
            defaultMetric="RECC"
          />
        </div>
      </div>

      {revising && (
        <ReviseModelModal
          kind="company"
          ticker={ticker}
          current={{ updateDate: header.updateDate, recc: header.recc, tp: header.tp, thesis: header.thesis }}
          onClose={() => setRevising(false)}
          onSaved={() => { setRevising(false); setReloadKey(k => k + 1); }}
        />
      )}

      {/* ── Actions: precio, ficha, versión y export ── */}
      <ModelActionBar
        kind="company"
        ticker={ticker}
        price={livePrice && {
          value: fmtSmall(livePrice.value),
          date:  fmtDate(livePrice.date),
          // Dual-class: el market cap proyectado sale de Bloomberg, no de precio × acciones.
          note:  header.hasSeries && livePrice.marketCap != null ? "Mkt cap BBG (series)" : undefined,
        }}
        versions={snapshots.map(s => ({ value: s.header.updateDate, label: fmtDate(s.header.updateDate) }))}
        selectedVersion={selectedDate}
        onSelectVersion={setSelectedDate}
        onExport={exportToExcel}
        onDelete={isAdmin ? handleDeleteVersion : undefined}
        deleting={deleting}
        infoGroups={[
          // Fecha de la versión (destacada si >3 meses), contexto vs Fichas PDF y comentario.
          { label: "Model updated", node: <ModelUpdateInfo kind="company" ticker={header.ticker} updateDate={header.updateDate} /> },
          { label: `Implied IRR (${irrHorizon}Y)`, node: irrResult.irr !== null
              ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 30 }}>
                  <span style={{
                    padding: "2px 10px", borderRadius: 4, fontWeight: 800, fontSize: 12, ...MONO,
                    background: irrResult.irr >= irrInputs.ke ? "rgba(0,30,175,0.12)" : "rgba(248,72,94,0.12)",
                    color: irrResult.irr >= irrInputs.ke ? C.GREEN : C.RED,
                  }}>{fmtPct(irrResult.irr, true)}</span>
                  <span style={{ fontSize: 10.5, color: C.TXT2, ...MONO }}>exit P/E {irrInputs.exitPe.toFixed(1)}x</span>
                </span>
              : <span style={{ color: C.TXT2, fontSize: 12 }}>—</span> },
        ]}
      />

      {/* ── View toggle: ficha resumida ↔ detalle completo ─────────────────── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "0 2px" }}>
        <span style={{ fontSize: 12, color: C.TXT2, fontFamily: FONT_SECONDARY }}>
          {showDetail
            ? `Full detail · ${years.length} years`
            : `Summary view · ${viewYears.filter(y => y < now).length} actual + ${viewYears.filter(y => y >= now).length} projected`}
        </span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => setShowDetail(v => !v)}
          aria-pressed={showDetail}
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            padding: "4px 12px", borderRadius: 5, cursor: "pointer",
            border: `1px solid ${C.ACC}`,
            background: showDetail ? C.ACC : C.WHITE,
            color:      showDetail ? C.WHITE : C.ACC,
            fontFamily: FONT_SECONDARY, fontWeight: 700, fontSize: 12.5, letterSpacing: "0.02em",
          }}
        >
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none"
            style={{ transform: showDetail ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
            <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {showDetail ? "Summary view" : "Show detail"}
        </button>
        <button
          type="button"
          onClick={() => setShowIrr(v => !v)}
          aria-pressed={showIrr}
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            padding: "4px 12px", borderRadius: 5, cursor: "pointer",
            border: `1px solid ${C.ACC}`,
            background: showIrr ? C.ACC : C.WHITE,
            color:      showIrr ? C.WHITE : C.ACC,
            fontFamily: FONT_SECONDARY, fontWeight: 700, fontSize: 12.5, letterSpacing: "0.02em",
          }}
        >
          IRR
          {irrResult.irr !== null && (
            <span style={{ ...MONO, fontWeight: 800, opacity: 0.85 }}>· {fmtPct(irrResult.irr, true)}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setShowDcf(v => !v)}
          aria-pressed={showDcf}
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            padding: "4px 12px", borderRadius: 5, cursor: "pointer",
            border: `1px solid ${C.ACC}`,
            background: showDcf ? C.ACC : C.WHITE,
            color:      showDcf ? C.WHITE : C.ACC,
            fontFamily: FONT_SECONDARY, fontWeight: 700, fontSize: 12.5, letterSpacing: "0.02em",
          }}
        >
          DCF
          {dcfResult.price !== null && (
            <span style={{ ...MONO, fontWeight: 800, opacity: 0.85 }}>· {fmtSmall(dcfResult.price)}</span>
          )}
        </button>
        </div>
      </div>

      {showIrr && (
        <ModelIrrPanel
          mode="pe"
          baseLabel="Net Income"
          inputs={irrInputs}
          defaults={irrDefaults}
          onChange={patch => setIrrEdits(prev => ({ ...prev, ...patch }))}
          onReset={() => setIrrEdits({})}
          result={irrResult}
          years={irrYearsData}
          refPrice={irrRefPrice}
          asOf={irrAsOf}
          ccyLabel={ccySuffix(header.currency, header.unit)}
        />
      )}

      {showDcf && (
        <ModelDcfPanel
          mode="fcff"
          inputs={dcfInputs}
          defaults={{ rate: DCF_DEFAULT_WACC, growth: DCF_DEFAULT_GROWTH }}
          ctx={dcfCtx}
          result={dcfResult}
          onChange={patch => setDcfEdits(prev => ({ ...prev, ...patch }))}
          onReset={() => setDcfEdits({})}
          ccyLabel={ccySuffix(header.currency, header.unit)}
        />
      )}

      {/* ── TABLE ─────────────────────────────────────────────────────────── */}
      <div style={{ overflow: "clip", borderRadius: 10 }}>
      {/* Scroll propio en los dos ejes: sin alto máximo el contenedor nunca scrollea en
          vertical (scrollea la página) y el `sticky top` de la fila de años no tiene
          contra qué pegarse. Así los años quedan fijos arriba y los indicadores a la
          izquierda mientras se navega la tabla. */}
      <div style={{
        background: C.WHITE,
        overflow: "auto",
        maxHeight: "calc(100dvh - 120px)",
        padding: isPhone ? "0 4px 8px" : "0 12px 12px",
      }}>
        <table style={{ borderCollapse: "collapse", fontSize: 13, tableLayout: "fixed", width: "100%" }}>

          {/* Year header */}
          <thead>
            <tr>
              <th style={{
                ...labelSticky, position: "sticky", left: 0, top: 0, zIndex: 3,
                // Regla 1 — título principal: dark-blue, blanco, MAYÚSCULAS, Aptos Bold.
                padding: "7px 10px", background: C.HDR, color: C.WHITE,
                fontFamily: FONT_PRIMARY,
                fontWeight: 700, fontSize: 12, letterSpacing: "0.06em",
                textTransform: "uppercase", textAlign: "left",
              }}>
                CCY{ccySuffix(header.currency, header.unit)}
              </th>
              {viewYears.map(yr => {
                const isEst = yr >= now;
                return (
                  <th key={yr} style={{
                    ...yearColW, position: "sticky", top: 0, zIndex: 2,
                    padding: "7px 7px", textAlign: "center",
                    background: C.HDR,
                    color: isEst ? "#FFBB8D" : C.WHITE,
                    fontWeight: 700, fontSize: 14,
                    borderLeft: yr === firstEst ? `2px solid rgba(255,255,255,0.35)` : `1px solid rgba(255,255,255,0.10)`,
                    ...MONO,
                  }}>
                    {yr}{isEst ? "E" : ""}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {/* ── FX del analista (arriba del IS): sólo tipos de cambio, sin factores de escala ── */}
            {([
              ...(fxPair ? [{ key: "fx_eop", label: `FX (${fxPair})`, title: fxEopTitle,
                get: (yr: number) => fmtFxRate(fxOf(yr)?.rate ?? null) }] : []),
              ...(showConsFx ? [{ key: "fx_cons", label: "FX to consensus currency",
                title: "Model fx_consensus: converts the model's numbers into the Bloomberg consensus currency.",
                get: (yr: number) => fmtFxRate(consensusFxRate(byYear.get(yr)?.fxConsensus ?? null)) }] : []),
            ]).map(r => (
              <tr key={r.key} style={{ borderBottom: `1px solid ${C.BDR}` }}>
                <td title={r.title} style={{
                  ...labelSticky, padding: CELL_PAD, paddingLeft: 10, background: C.DRV_BG,
                  fontFamily: FONT_SECONDARY, color: C.TXT2, fontSize: 12, cursor: "help",
                }}>{r.label}</td>
                {viewYears.map(yr => {
                  const v = r.get(yr);
                  return (
                    <td key={yr} style={{
                      ...yearColW, padding: CELL_PAD, textAlign: "center", background: C.DRV_BG,
                      borderLeft: colBorder(yr), ...MONO, fontSize: 12,
                      color: v === "—" ? C.TXT2 : C.TXT, fontWeight: v === "—" ? 400 : 700,
                    }}>{v}</td>
                  );
                })}
              </tr>
            ))}

            {/* ── Standard sections ───────────────────────────────────────── */}
            {SECTIONS.map(section => (
              <React.Fragment key={section.key}>
                <tr>
                  <td colSpan={viewYears.length + 1} style={{
                    // Banda de sección en dark-blue (como la ficha del modelo); el
                    // king-blue queda para las sub-secciones de KPI.
                    ...labelSticky, position: "sticky", left: 0,
                    padding: "4px 10px", background: C.HDR, color: C.WHITE,
                    fontFamily: FONT_SECONDARY,
                    fontWeight: 700, fontSize: 11.5, letterSpacing: "0.10em",
                    textTransform: "uppercase", maxWidth: "none",
                    borderTop: "2px solid rgba(255,255,255,0.05)",
                  }}>
                    {section.title}
                  </td>
                </tr>

                {viewRows(section).map(row => {
                  const look         = lookOf(row);
                  const isDerived    = look === "sub";
                  const isPlain      = look === "plain";
                  const isConsensus  = row.kind === "consensus";
                  const isVsCons     = look === "vs";
                  const rowBg        = isDerived ? C.DRV_BG : C.WHITE;
                  const paddingLeft  = 10 + (row.indent ?? 0) * 14;

                  return (
                    <tr
                      key={row.key}
                      style={{ borderBottom: `1px solid ${C.BDR}` }}
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.04)"; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ""; }}
                    >
                      {/* Label — Regla 5: columna de indicadores en Arial Bold king-blue.
                          Las filas derivadas / vs-consenso bajan a texto secundario para
                          no competir con los conceptos principales. */}
                      <td style={{
                        ...labelSticky,
                        padding: CELL_PAD,
                        paddingLeft,
                        background: rowBg,
                        fontFamily: FONT_SECONDARY,
                        color:      isDerived || isVsCons ? C.TXT2 : isConsensus || isPlain ? C.TXT : C.IND,
                        fontWeight: isDerived || isVsCons || isPlain ? 400 : 700,
                        fontStyle:  isDerived ? "italic" : "normal",
                        fontSize:   isDerived || isVsCons ? 12.5 : 13,
                      }}>
                        {row.label}
                      </td>

                      {/* Value cells */}
                      {viewYears.map(yr => {
                        const d    = byYear.get(yr)!;
                        const prev = byYear.get(yr - 1) ?? null;
                        const isEst = d.isEst;

                        // Compute value
                        let value: number | null = null;
                        let vsConsValue: number | null = null;

                        if (isVsCons && row.bbgKeys && row.modelFn) {
                          const bbgVal   = getConsensus(row.bbgKeys, yr);
                          const modelRaw = row.modelFn(d);
                          const modelVal = modelRaw !== null ? modelRaw * (d.fxConsensus ?? 1) : null;
                          if (bbgVal !== null && modelVal !== null && bbgVal !== 0) {
                            vsConsValue = (modelVal - bbgVal) / Math.abs(bbgVal);
                          }
                          value = vsConsValue;
                        } else if (isConsensus && row.bbgKeys) {
                          value = getConsensus(row.bbgKeys, yr);
                        } else if (row.fn) {
                          value = row.fn(d, prev);
                        }

                        // Cell background
                        const cellBg = isDerived
                          ? C.DRV_BG
                          : (isConsensus || (!isDerived && !isVsCons)) && isEst
                          ? C.EST_BG
                          : C.WHITE;

                        if (isVsCons) {
                          const vstyle = vsConStyle(value);
                          return (
                            <td key={yr} style={{
                              ...yearColW, padding: CELL_PAD, textAlign: "center",
                              borderLeft: colBorder(yr), ...MONO,
                              fontSize: 12.5, background: cellBg,
                              ...vstyle,
                            }}>
                              {value === null ? "—" : fmtPct(value, false)}
                            </td>
                          );
                        }

                        const { text, color } = renderCell(value, row.fmt, !!row.colorize);
                        // Celda viva (price_range_52w): el precio en años proyectados y, con has_series,
                        // también el market cap (viene de Bloomberg, no de precio × acciones).
                        const liveCell = (row.key === "price" && d.priceIsLive) || (row.key === "mktcap" && d.mcapIsLive);
                        return (
                          <td key={yr} style={{
                            ...yearColW, padding: CELL_PAD, textAlign: "center",
                            background: liveCell ? C.LIVE_BG : cellBg,
                            color:      liveCell ? C.LIVE_TXT : color,
                            // El subrayado turquesa marca "precio de mercado" sin
                            // necesidad de un relleno fuerte que compita con la tabla.
                            boxShadow:  liveCell ? `inset 0 -2px 0 ${C.LIVE_ACC}` : undefined,
                            fontWeight: liveCell ? 800 : isDerived || isPlain ? 400 : 600,
                            fontStyle:  isDerived ? "italic" : "normal",
                            fontSize:   isDerived ? 12.5 : 13,
                            borderLeft: colBorder(yr),
                            ...MONO,
                          }}>
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}

            {/* ── KPI sections ────────────────────────────────────────────── */}
            {kpiSections.length > 0 && (
              <>
                {/* KPI master header */}
                <tr>
                  <td colSpan={viewYears.length + 1} style={{
                    // Regla 1 — título principal del bloque KPI.
                    ...labelSticky, position: "sticky", left: 0,
                    padding: "4px 10px", background: C.HDR, color: C.WHITE,
                    fontFamily: FONT_PRIMARY,
                    fontWeight: 700, fontSize: 11.5, letterSpacing: "0.10em",
                    textTransform: "uppercase", maxWidth: "none",
                    borderTop: "2px solid rgba(255,255,255,0.05)",
                  }}>
                    KPI
                  </td>
                </tr>

                {kpiSections.map(({ sectionName, kpis }) => (
                  <React.Fragment key={`kpisec-${sectionName}`}>
                    {/* Sub-section header */}
                    <tr>
                      <td colSpan={viewYears.length + 1} style={{
                        // Regla 2 — subtítulo: king-blue con texto BLANCO Arial Bold.
                        ...labelSticky, position: "sticky", left: 0,
                        padding: "3px 16px", background: C.SEC_SUB, color: C.WHITE,
                        fontFamily: FONT_SECONDARY,
                        fontWeight: 700, fontSize: 11.5, letterSpacing: "0.08em",
                        textTransform: "uppercase", maxWidth: "none",
                        borderTop: `1px solid rgba(255,255,255,0.07)`,
                      }}>
                        {sectionName}
                      </td>
                    </tr>

                    {kpis.map(({ kpiName, kpiOrder, byYear: kByYear }) => {
                      const hasPct = kpiName.includes("%");   // sólo '%' → azul + porcentaje
                      const fmt: Fmt = hasPct ? "pct_plain" : "abs";

                      return (
                        <tr
                          // Por kpiOrder, no por nombre: "Var %" se repite dentro de la sección.
                          key={`kpi-${sectionName}-${kpiOrder}`}
                          style={{ borderBottom: `1px solid ${C.BDR}` }}
                          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.04)"; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ""; }}
                        >
                          {/* Regla 5 — columna de indicadores: Arial Bold en king-blue. */}
                          <td style={{
                            ...labelSticky, padding: CELL_PAD, paddingLeft: 22,
                            background: hasPct ? C.DRV_BG : C.WHITE,
                            fontFamily: FONT_SECONDARY,
                            color: C.IND, fontWeight: 700, fontSize: 13,
                          }}>
                            {kpiName}
                          </td>
                          {viewYears.map(yr => {
                            const v    = kByYear.get(yr) ?? null;
                            const isEst = (byYear.get(yr)?.isEst) ?? false;
                            const { text, color } = renderCell(v, fmt, false);
                            return (
                              <td key={yr} style={{
                                ...yearColW, padding: CELL_PAD, textAlign: "center",
                                background: hasPct ? C.DRV_BG : isEst ? C.EST_BG : C.WHITE,
                                color: hasPct ? C.BLUE : color, fontWeight: 600, fontSize: 13,
                                borderLeft: colBorder(yr), ...MONO,
                              }}>
                                {text}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))}
              </>
            )}
          </tbody>
        </table>
      </div>
      </div>

      {/* ── Footer ───────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 2px" }}>
        <span style={{ fontSize: 10, color: "rgba(13,13,56,0.45)", fontStyle: "italic" }}>
           Updated {header.updateDate}
          {!isLatest && " · Viewing historical version"}
        </span>
        <span style={{ fontSize: 10, color: "rgba(13,13,56,0.45)" }}>Bloomberg / Internal</span>
      </div>
    </div>
  );
}
