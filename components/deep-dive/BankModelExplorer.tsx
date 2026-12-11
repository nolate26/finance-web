"use client";

import React, { useState, useEffect, useMemo } from "react";
import { usePhone } from "@/lib/useBreakpoint";
import * as XLSX from "xlsx-js-style";
import type {
  BankModelHistoryPayload,
  BankFinancialRow,
  BankKpiRow,
} from "@/app/api/companies/[ticker]/bank-model/route";
import { consensusScaleFactor } from "@/lib/consensusScale";
import { ccySuffix } from "@/lib/ccySuffix";
import { tickerPath } from "@/lib/issuer";
import { bankEffMarketCap, bankPe } from "@/lib/modelMultiples";
import ModelEstimateChart, { buildEstimateRows, type EstimateMetric, type EstimateRow } from "@/components/deep-dive/ModelEstimateChart";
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
import { computeModelIrr, irrYears } from "@/lib/modelIrr";
import ModelIrrPanel, { exitMultipleOf, type IrrInputs, type IrrDefaults } from "@/components/deep-dive/ModelIrrPanel";
import { dcfYears } from "@/lib/modelDcf";
import ModelDcfPanel, { runDcf, type DcfInputs, type DcfContext } from "@/components/deep-dive/ModelDcfPanel";
import BankBlendPanel, { runBankBlend, BLEND_DEFAULTS, type BlendInputs, type BlendContext } from "@/components/deep-dive/BankBlendPanel";
import { buildDcfSheet, buildIrrSheet } from "@/lib/valuationExportSheets";

// ── Estimate-evolution chart metrics (Net Income default) ────────────────────────
// Banks don't carry EBITDA / FCFE, so we track the closest analogues.
// Orden de priorización del manual sobre fondo claro: dark-blue → blue → king-blue.
const ESTIMATE_METRICS: EstimateMetric[] = [
  { key: "NI",  label: "Net Income", gradId: "bme_ni",  colors: [PATRIA.darkBlue, PATRIA.darkSkyBlue] },
  { key: "REV", label: "Revenue",    gradId: "bme_rev", colors: [PATRIA.kingBlue, PATRIA.skyBlue] },
  { key: "EPS", label: "EPS",        gradId: "bme_eps", colors: [PATRIA.orange,   PATRIA.lightOrange] },
];

// ── Palette — Manual de Identidad PATRIA ───────────────────────────────────────
const C = {
  HDR:     PATRIA.darkBlue,           // Regla 1 — banda de título principal
  SEC_SUB: PATRIA.kingBlue,           // Regla 2 — subtítulo de sección
  IND:     PATRIA.kingBlue,           // Regla 5 — columna de indicadores sobre fondo claro
  EST_BG:  "rgba(255,107,6,0.06)",    // años estimados: tinte naranja del manual
  DRV_BG:  "#F5F7FD",                 // filas derivadas: dark-blue al 3%
  BDR:     BORDER.base,
  BLUE:    PATRIA.blue,               // positivo / buy
  ACC:     PATRIA.kingBlue,           // botones y elementos interactivos
  RED:     PATRIA.pink,               // negativo / sell
  GREEN:   PATRIA.blue,               // positivo (el manual no incluye verde)
  TXT:     PATRIA.darkBlue,           // Regla 4
  TXT2:    TEXT.label,
  WHITE:   PATRIA.white,
  // Mismo criterio que ModelExplorer: tinte + acento turquesa en vez del relleno
  // lightTurquoise sólido, que sobre la paleta azul leía como resaltador verdoso.
  LIVE_BG:  "rgba(70,232,224,0.16)",
  LIVE_TXT: PATRIA.darkBlue,
  LIVE_ACC: PATRIA.turquoise,
};

// ── Safe math ──────────────────────────────────────────────────────────────────
const divz = (a: number | null, b: number | null): number | null =>
  a === null || b === null || b === 0 ? null : a / b;
const yoy = (cur: number | null, prev: number | null): number | null =>
  cur === null || prev === null || prev === 0 ? null : cur / prev - 1;

// ── Formatters ─────────────────────────────────────────────────────────────────
// Montos: #,##0 con negativos entre paréntesis, cero/null = "-".
const fmtMoney = (v: number | null): string => {
  if (v === null) return "-";
  const abs = Math.abs(v);
  if (abs < 0.005) return "-";                 // efectivamente cero
  // |v| < 10 → 2 decimales · 10–50 → 1 decimal · ≥50 → entero (negativos entre paréntesis).
  if (abs < 50) {
    const dec = abs < 10 ? 2 : 1;
    const s = abs.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return v < 0 ? `(${s})` : s;
  }
  const r = Math.round(v);
  if (r === 0) return "-";
  const s = Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return r < 0 ? `(${s})` : s;
};
// Porcentajes: 0.0% (signo + para filas con colorize / variaciones).
const fmtPct = (v: number | null, signed = false): string => {
  if (v === null) return "-";
  const p = v * 100;
  return (signed && p >= 0 ? "+" : "") + p.toFixed(1) + "%";
};
// Múltiplos: 0.0x.
const fmtMult = (v: number | null): string => (v === null ? "-" : v.toFixed(1) + "x");

// ── Enriched year data ─────────────────────────────────────────────────────────
interface YearData extends BankFinancialRow {
  isEst:        boolean;
  effPrice:     number | null;
  effMarketCap: number | null;
  priceIsLive:  boolean;   // true si effPrice viene de price_range_52w (año proyectado con precio vivo)
}

function enrich(financials: BankFinancialRow[], livePrice: number | null): YearData[] {
  const now = new Date().getFullYear();
  return financials.map(f => {
    const isEst = f.year >= now;
    // En años proyectados, si hay precio de mercado (price_range_52w) lo usamos en vez del precio
    // del modelo y recomputamos el market cap con él, para que TODOS los múltiplos derivados
    // (P/E, P/TBV, dividend yield, buyback yield…) queden calculados con el precio vivo.
    const priceIsLive = isEst && livePrice !== null;
    const effPrice    = priceIsLive ? livePrice : f.sharePrice;

    // bank_financials no tiene fxEop: en proyectados se re-marca el market_cap del modelo por
    // la razón de precios (vivo / modelo). Las reglas viven en lib/modelMultiples, compartidas
    // con la tabla Estimates para que el P/E coincida en ambas vistas.
    const effMarketCap = bankEffMarketCap(f, priceIsLive ? livePrice : null);

    return { ...f, isEst, effPrice, effMarketCap, priceIsLive };
  });
}

// ── Row types ──────────────────────────────────────────────────────────────────
type Fmt = "money" | "pct" | "mult";
type RowKind = "raw" | "derived" | "consensus" | "vs_consensus";
// Peso visual de la fila (mismo criterio que ModelExplorer):
//   main  → concepto principal, negrita king-blue
//   sub   → ratio auxiliar, itálica gris sobre fondo tenue
//   plain → dato de referencia sin énfasis (precio, market cap, múltiplos)
type Look = "main" | "sub" | "plain";

interface RowSpec {
  key:       string;
  label:     string;
  kind:      RowKind;
  fmt:       Fmt;
  indent?:   number;
  colorize?: boolean;                                   // pct rows: blue/red + signed
  look?:     Look;                                      // default: derived → sub, resto → main
  detail?:   boolean;                                   // sólo visible con "Ver detalle"
  fn?:       (y: number, by: Map<number, YearData>) => number | null;
  conKeys?:  string[];                                  // consensus / vs_consensus metric match
  modelFn?:  (d: YearData) => number | null;            // vs_consensus: model side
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

// Consensus metric matchers (Bloomberg metric name → bank field).
const REV_KEYS = ["revenue", "revenues", "sales", "net revenues"];
const NI_KEYS  = ["ni", "net income", "net profit", "netincome", "controlling", "net_income"];

// ── Derived helpers used by row fns (pure: read the year map directly) ───────────
const fld = (by: Map<number, YearData>, y: number, k: keyof BankFinancialRow): number | null =>
  (by.get(y)?.[k] as number | null | undefined) ?? null;
// Market cap efectivo: en años proyectados ya viene re-marcado al precio vivo (ver enrich).
// Todos los múltiplos que dividen por market cap deben pasar por acá, no por fld(...,"marketCap").
const effMcap = (by: Map<number, YearData>, y: number): number | null =>
  by.get(y)?.effMarketCap ?? null;
const neg = (v: number | null): number | null => (v === null ? null : -v);
function divBuyback(by: Map<number, YearData>, y: number): number | null {
  const dv = neg(fld(by, y, "dividend"));
  const bb = neg(fld(by, y, "buybacks"));
  if (dv === null && bb === null) return null;
  return (dv ?? 0) + (bb ?? 0);
}
function peRatio(by: Map<number, YearData>, y: number): number | null {
  return bankPe(effMcap(by, y), fld(by, y, "controllingNetIncome"));
}
function peg1(y: number, by: Map<number, YearData>): number | null {
  const pe = peRatio(by, y);
  const e0 = fld(by, y, "eps");
  const e1 = fld(by, y + 1, "eps");
  if (pe === null || e0 === null || e0 === 0 || e1 === null) return null;
  const gPct = (e1 / e0 - 1) * 100;
  if (gPct === 0) return null;
  return pe / gPct;
}
function peg2(y: number, by: Map<number, YearData>): number | null {
  const pe = peRatio(by, y);
  const e0 = fld(by, y, "eps");
  const e2 = fld(by, y + 2, "eps");
  if (pe === null || e0 === null || e0 <= 0 || e2 === null || e2 <= 0) return null;
  const cagrPct = (Math.pow(e2 / e0, 1 / 2) - 1) * 100;
  if (cagrPct === 0) return null;
  return pe / cagrPct;
}

// ROE sobre patrimonio de cierre del año anterior (mismo criterio que la fila ROE).
const roeOf = (by: Map<number, YearData>, y: number): number | null =>
  divz(fld(by, y, "controllingNetIncome"), fld(by, y - 1, "controllingEquity"));

// ── Section definitions ────────────────────────────────────────────────────────
// Mismo formato que la ficha de empresas (ModelExplorer): las filas `detail` no
// forman parte de la vista resumida y aparecen en su lugar lógico con "Ver detalle".
const SECTIONS: Section[] = [
  // 1. INCOME STATEMENT
  {
    key: "is", title: "Income Statement",
    rows: [
      { key: "rev",        label: "Revenue ($)",                    kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "revenue") },
      { key: "rev_yoy",    label: "Var %",                          kind: "derived", fmt: "pct", colorize: true, indent: 1, fn: (y, by) => yoy(fld(by, y, "revenue"), fld(by, y - 1, "revenue")) },
      { key: "nii",        label: "Net interest income ($)",        kind: "raw",     fmt: "money", look: "plain", indent: 1, fn: (y, by) => fld(by, y, "netInterestIncome") },
      { key: "nii_pr",     label: "% Revenues",                     kind: "derived", fmt: "pct", indent: 2, detail: true, fn: (y, by) => divz(fld(by, y, "netInterestIncome"), fld(by, y, "revenue")) },
      { key: "nim",        label: "NIM (%) - NII / IEA",            kind: "raw",     fmt: "pct", look: "plain", indent: 2, fn: (y, by) => fld(by, y, "nim") },
      { key: "cor",        label: "CoR (%) - Provisions / Loans",   kind: "raw",     fmt: "pct", look: "plain", indent: 2, fn: (y, by) => fld(by, y, "cor") },
      { key: "ra_nim",     label: "Risk adjusted NIM (%)",          kind: "raw",     fmt: "pct", look: "plain", indent: 3, fn: (y, by) => fld(by, y, "riskAdjustedNim") },
      { key: "nfi",        label: "Net fee income ($)",             kind: "raw",     fmt: "money", look: "plain", indent: 1, detail: true, fn: (y, by) => fld(by, y, "netFeeIncome") },
      { key: "nfi_pr",     label: "% Revenues",                     kind: "derived", fmt: "pct", indent: 2, detail: true, fn: (y, by) => divz(fld(by, y, "netFeeIncome"), fld(by, y, "revenue")) },
      { key: "treas",      label: "Treasury income ($)",            kind: "raw",     fmt: "money", look: "plain", indent: 1, detail: true, fn: (y, by) => fld(by, y, "treasuryIncome") },
      { key: "treas_pr",   label: "% Revenues",                     kind: "derived", fmt: "pct", indent: 2, detail: true, fn: (y, by) => divz(fld(by, y, "treasuryIncome"), fld(by, y, "revenue")) },
      { key: "other",      label: "Other income ($)",               kind: "raw",     fmt: "money", look: "plain", indent: 1, detail: true, fn: (y, by) => fld(by, y, "otherIncome") },
      { key: "other_pr",   label: "% Revenues",                     kind: "derived", fmt: "pct", indent: 2, detail: true, fn: (y, by) => divz(fld(by, y, "otherIncome"), fld(by, y, "revenue")) },
      { key: "prov",       label: "Provision expenses ($)",         kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "provisionExpenses") },
      { key: "sga",        label: "SG&A ($)",                       kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "sga") },
      { key: "sga_yoy",    label: "Var %",                          kind: "derived", fmt: "pct", colorize: true, indent: 1, fn: (y, by) => yoy(fld(by, y, "sga"), fld(by, y - 1, "sga")) },
      { key: "eff",        label: "Efficiency (%)",                 kind: "raw",     fmt: "pct", look: "plain", indent: 1, fn: (y, by) => fld(by, y, "efficiency") },
      { key: "cta",        label: "Cost to assets (%)",             kind: "raw",     fmt: "pct", look: "plain", indent: 1, detail: true, fn: (y, by) => fld(by, y, "costToAssets") },
      { key: "ebt",        label: "EBT ($)",                        kind: "raw",     fmt: "money", detail: true, fn: (y, by) => fld(by, y, "ebt") },
      { key: "taxes",      label: "Taxes ($)",                      kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "taxes") },
      { key: "cni",        label: "Controlling Net Income ($)",     kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "controllingNetIncome") },
      { key: "cni_yoy",    label: "Var %",                          kind: "derived", fmt: "pct", colorize: true, indent: 1, fn: (y, by) => yoy(fld(by, y, "controllingNetIncome"), fld(by, y - 1, "controllingNetIncome")) },
      { key: "eps",        label: "EPS ($)",                        kind: "raw",     fmt: "money", look: "plain", detail: true, fn: (y, by) => fld(by, y, "eps") },
      { key: "shares",     label: "# Shares (mn)",                  kind: "raw",     fmt: "money", look: "plain", detail: true, fn: (y, by) => fld(by, y, "shares") },
    ],
  },

  // 2. BLOOMBERG CONSENSUS (sourced from consensus_estimates, like the company view)
  {
    key: "bbg", title: "Bloomberg Consensus",
    rows: [
      { key: "bbg_rev",    label: "Revenue ($)",                    kind: "consensus",    fmt: "money", detail: true, conKeys: REV_KEYS },
      { key: "bbg_rev_vs", label: "vs Consensus (%)",               kind: "vs_consensus", fmt: "pct", indent: 1, detail: true, conKeys: REV_KEYS, modelFn: d => d.revenue ?? null },
      { key: "bbg_ni",     label: "Controlling Net Income ($)",     kind: "consensus",    fmt: "money", conKeys: NI_KEYS },
      { key: "bbg_ni_vs",  label: "vs Consensus (%)",               kind: "vs_consensus", fmt: "pct", indent: 1, conKeys: NI_KEYS, modelFn: d => d.controllingNetIncome ?? null },
    ],
  },

  // 3. BALANCE
  {
    key: "bs", title: "Balance",
    rows: [
      { key: "iea",      label: "Interest earning assets ($)",      kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "interestEarningAssets") },
      { key: "gloans",   label: "Gross loans ($)",                  kind: "raw",     fmt: "money", indent: 1, fn: (y, by) => fld(by, y, "grossLoans") },
      { key: "gl_yoy",   label: "Var %",                            kind: "derived", fmt: "pct", colorize: true, indent: 1, fn: (y, by) => yoy(fld(by, y, "grossLoans"), fld(by, y - 1, "grossLoans")) },
      { key: "allow",    label: "Allowances for loan losses ($)",   kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "allowancesLoanLosses") },
      { key: "vprov",    label: "Voluntary provisions ($)",         kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "voluntaryProvisions") },
      { key: "overdue",  label: "Overdue loans ($)",                kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "overdueLoans") },
      { key: "sec",      label: "Securities ($)",                   kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "securities") },
      { key: "tassets",  label: "Total assets ($)",                 kind: "raw",     fmt: "money", detail: true, fn: (y, by) => fld(by, y, "totalAssets") },
      { key: "totdep",   label: "Total deposits ($)",               kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "totalDeposits") },
      { key: "ddep",     label: "Demand deposits ($)",              kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "demandDeposits") },
      { key: "tdep",     label: "Time deposits ($)",                kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "timeDeposits") },
      { key: "d_f",      label: "Deposits / Funding (%)",           kind: "derived", fmt: "pct", indent: 1, fn: (y, by) => divz(fld(by, y, "totalDeposits"), fld(by, y, "totalFunding")) },
      { key: "l_d",      label: "Loans / Deposits",                 kind: "derived", fmt: "mult", indent: 1, detail: true, fn: (y, by) => divz(fld(by, y, "grossLoans"), fld(by, y, "totalDeposits")) },
      { key: "ibl",      label: "Interest bearing liabilities ($)", kind: "raw",     fmt: "money", detail: true, fn: (y, by) => fld(by, y, "interestBearingLiabilities") },
      { key: "tfund",    label: "Total funding ($)",                kind: "raw",     fmt: "money", detail: true, fn: (y, by) => fld(by, y, "totalFunding") },
      { key: "ceq",      label: "Controlling Equity ($)",           kind: "raw",     fmt: "money", detail: true, fn: (y, by) => fld(by, y, "controllingEquity") },
      { key: "teq",      label: "Tangible Equity ($)",              kind: "raw",     fmt: "money", fn: (y, by) => fld(by, y, "tangibleEquity") },
      { key: "a_e",      label: "Assets / Equity",                  kind: "derived", fmt: "mult", look: "main", fn: (y, by) => divz(fld(by, y, "totalAssets"), fld(by, y, "controllingEquity")) },
      { key: "roe",      label: "ROE (NI / Equity)",                kind: "derived", fmt: "pct", look: "main", detail: true, fn: (y, by) => roeOf(by, y) },
    ],
  },

  // 4. CASH FLOW / RETURNS — fuera de la vista resumida (la ficha lleva yield y payout
  // en Market Multiples); sólo aparece con "Ver detalle".
  {
    key: "cf", title: "Cash Flow / Returns",
    rows: [
      { key: "div_bb",  label: "Dividend + Buyback",   kind: "derived", fmt: "money", look: "main", detail: true, fn: (y, by) => divBuyback(by, y) },
      { key: "div",     label: "Dividend ($)",         kind: "raw",     fmt: "money", indent: 1, detail: true, fn: (y, by) => fld(by, y, "dividend") },
      { key: "dps",     label: "DPS ($)",              kind: "raw",     fmt: "money", indent: 1, look: "plain", detail: true, fn: (y, by) => fld(by, y, "dps") },
      { key: "bb",      label: "Buybacks ($)",         kind: "raw",     fmt: "money", indent: 1, detail: true, fn: (y, by) => fld(by, y, "buybacks") },
    ],
  },

  // 5. MARKET MULTIPLES
  {
    key: "mm", title: "Market Multiples",
    rows: [
      { key: "price",   label: "Share Price ($) - LCCY",       kind: "raw",     fmt: "money", fn: (y, by) => by.get(y)?.effPrice ?? null },
      { key: "mktcap",  label: "Market Cap ($) - LCCY",        kind: "raw",     fmt: "money", fn: (y, by) => effMcap(by, y) },
      { key: "pe",      label: "P/E",                          kind: "derived", fmt: "mult", fn: (y, by) => peRatio(by, y) },
      { key: "pbv",     label: "P/BV",                         kind: "derived", fmt: "mult", detail: true, fn: (y, by) => divz(effMcap(by, y), fld(by, y, "controllingEquity")) },
      { key: "ptbv",    label: "P/TBV",                        kind: "derived", fmt: "mult", fn: (y, by) => divz(effMcap(by, y), fld(by, y, "tangibleEquity")) },
      { key: "roe_t",   label: "ROE",                          kind: "derived", fmt: "pct", fn: (y, by) => divz(fld(by, y, "controllingNetIncome"), fld(by, y - 1, "tangibleEquity")) },
      { key: "peg1",    label: "PEG (PE / next year EPS g%)",  kind: "derived", fmt: "mult", detail: true, fn: (y, by) => peg1(y, by) },
      { key: "peg2",    label: "PEG (PE / next 2y EPS CAGR)",  kind: "derived", fmt: "mult", detail: true, fn: (y, by) => peg2(y, by) },
      { key: "dbb_yld", label: "Dividend + Buyback Yield (%)", kind: "derived", fmt: "pct", colorize: true, fn: (y, by) => divz(divBuyback(by, y), effMcap(by, y)) },
      { key: "div_yld", label: "Dividend Yield (%)",           kind: "derived", fmt: "pct", colorize: true, indent: 1, detail: true, fn: (y, by) => divz(neg(fld(by, y, "dividend")), effMcap(by, y)) },
      { key: "bb_yld",  label: "Buybacks Yield (%)",           kind: "derived", fmt: "pct", colorize: true, indent: 1, detail: true, fn: (y, by) => divz(neg(fld(by, y, "buybacks")), effMcap(by, y)) },
      { key: "payout",  label: "Net Income Payout",            kind: "raw",     fmt: "pct", look: "sub", indent: 1, fn: (y, by) => fld(by, y, "payout") },
    ],
  },
];

// Ventana resumida: 3 últimos años reales + 3 primeros proyectados, recalculada con el
// año calendario (mismo corte que `isEst`) — ver compactYears en ModelExplorer.
const HIST_YEARS = 3;
const EST_YEARS  = 3;
function compactYears(years: number[], now: number): number[] {
  return [
    ...years.filter(y => y <  now).slice(-HIST_YEARS),
    ...years.filter(y => y >= now).slice(0, EST_YEARS),
  ];
}

// Supuestos por defecto de la TIR de bancos que no salen de datos.
const IRR_DEFAULT_HORIZON  = 3;
const IRR_DEFAULT_KE       = 0.12;
const IRR_DEFAULT_GROWTH   = 0.04;
const IRR_DEFAULT_ROE_STEP = 0.02;

// Supuestos por defecto del DCF de bancos (DDM a Ke): los mismos Ke y g de la TIR.
const DCF_DEFAULT_KE     = IRR_DEFAULT_KE;
const DCF_DEFAULT_GROWTH = IRR_DEFAULT_GROWTH;
const DCF_DEFAULT_STEP   = 0.005;

// ── Cell renderer ──────────────────────────────────────────────────────────────
function renderCell(value: number | null, fmt: Fmt, colorize: boolean): { text: string; color: string } {
  if (value === null) return { text: "-", color: "rgba(13,13,56,0.45)" };
  let text: string;
  let color: string = C.TXT;
  switch (fmt) {
    case "money": text = fmtMoney(value); break;
    case "pct":
      text = fmtPct(value, colorize);
      if (colorize) color = value > 0.0005 ? C.BLUE : value < -0.0005 ? C.RED : C.TXT2;
      break;
    case "mult":  text = fmtMult(value);  break;
  }
  return { text, color };
}

function vsConStyle(v: number | null): React.CSSProperties {
  if (v === null) return { color: "rgba(13,13,56,0.45)" };
  if (v > 0.001)  return { background: "rgba(0,30,175,0.12)", color: C.GREEN, fontWeight: 700 };
  if (v < -0.001) return { background: "rgba(248,72,94,0.12)", color: C.RED,   fontWeight: 700 };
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
interface BankKpiSection {
  sectionName: string;
  kpis: { kpiName: string; kpiOrder: number; byYear: Map<number, number | null> }[];
}

// Keyed by kpiOrder (NOT kpiName) — kpiName repeats within a section ("Var %").
function buildBankKpiSections(kpis: BankKpiRow[]): BankKpiSection[] {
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

// ── Consensus types ────────────────────────────────────────────────────────────
export interface ConsensusPoint {
  date:   string;
  metric: string;
  period: string;
  value:  number;
}

// ── Compute a single (row, year) value ──────────────────────────────────────────
function rowValue(
  row: RowSpec,
  year: number,
  by: Map<number, YearData>,
  getCon: (keys: string[], year: number) => number | null,
): number | null {
  if (row.kind === "consensus" && row.conKeys) {
    return getCon(row.conKeys, year);
  }
  if (row.kind === "vs_consensus" && row.conKeys && row.modelFn) {
    const con = getCon(row.conKeys, year);
    const mod = row.modelFn(by.get(year) ?? ({} as YearData));
    if (con === null || mod === null || con === 0) return null;
    return (mod - con) / Math.abs(con);
  }
  return row.fn ? row.fn(year, by) : null;
}

// ── Main component ─────────────────────────────────────────────────────────────
interface BankModelExplorerProps {
  ticker:              string;
  consensusEstimates?: ConsensusPoint[];
}

export default function BankModelExplorer({ ticker, consensusEstimates = [] }: BankModelExplorerProps) {
  // Teléfono: la columna de indicadores baja de 300 a 140px (las etiquetas se parten en
  // dos líneas) y los años a 72px — en 390px entran tres años en vez de uno.
  const isPhone = usePhone();
  const [history,      setHistory]      = useState<BankModelHistoryPayload | null>(null);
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
  const [blendEdits,   setBlendEdits]   = useState<Partial<BlendInputs>>({});
  const [showBlend,    setShowBlend]    = useState(false);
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
    setBlendEdits({});

    fetch(`/api/companies/${tickerPath(ticker)}/bank-model`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: BankModelHistoryPayload) => {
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

  const enriched = useMemo(
    () => (snapshot ? enrich(snapshot.financials, history?.livePrice?.value ?? null) : []),
    [snapshot, history],
  );

  const byYear = useMemo(() => {
    const m = new Map<number, YearData>();
    for (const d of enriched) m.set(d.year, d);
    return m;
  }, [enriched]);

  const years = useMemo(() => enriched.map(d => d.year), [enriched]);

  const kpiSections = useMemo(
    () => buildBankKpiSections(snapshot?.kpis ?? []),
    [snapshot],
  );

  // Estimate evolution: how the analyst's projections for the current + next year
  // moved across every published revision (oldest → newest).
  const estimate = useMemo(() => {
    const snaps = history?.snapshots ?? [];
    const cy = new Date().getFullYear();
    const yrs = [cy, cy + 1];
    const rowsByMetric: Record<string, EstimateRow[]> = {
      NI:  buildEstimateRows(snaps, yrs, (r) => r.controllingNetIncome),
      REV: buildEstimateRows(snaps, yrs, (r) => r.revenue),
      EPS: buildEstimateRows(snaps, yrs, (r) => r.eps),
    };
    return { rowsByMetric, years: yrs.map(String) };
  }, [history]);

  // Latest consensus value per (metric, period).
  const latestConsensus = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const c of consensusEstimates) {
      if (!map.has(c.metric)) map.set(c.metric, new Map());
      map.get(c.metric)!.set(c.period, c.value);
    }
    return map;
  }, [consensusEstimates]);

  // Raw consensus (sin escalar) para una métrica/año.
  const rawCon = (keys: string[], year: number): number | null => {
    const period = String(year);
    for (const [dbMetric, periods] of latestConsensus) {
      const lc = dbMetric.toLowerCase();
      if (keys.some(k => lc === k || lc.replace(/_/g, "") === k.replace(/[\s_]/g, ""))) {
        const v = periods.get(period);
        return v != null ? v : null;
      }
    }
    return null;
  };

  // consensus_estimates puede venir en 1× o 1000× la escala del modelo de banco (que se
  // guarda en crudo). Detectamos el factor potencia-de-1000 comparando consenso vs modelo;
  // fallback 1 preserva el comportamiento histórico (sin división) cuando no hay overlap.
  const scaleFactor = useMemo(() => {
    const model: (number | null)[] = [];
    const cons:  (number | null)[] = [];
    const add = (keys: string[], modelOf: (d: YearData) => number | null) => {
      for (const d of enriched) { model.push(modelOf(d)); cons.push(rawCon(keys, d.year)); }
    };
    add(NI_KEYS,  d => d.controllingNetIncome);
    add(REV_KEYS, d => d.revenue);
    return consensusScaleFactor(model, cons, 1);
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

  // ── TIR implícita (salida por P/BV teórico) ─────────────────────────────────
  // Base de salida = Controlling Equity del año N; múltiplo = (ROE − g) / (Ke − g).
  const irrYearsData = useMemo(
    () => irrYears(enriched.filter(d => d.isEst).map(d => ({
      year: d.year, effMarketCap: d.effMarketCap, exitBase: d.controllingEquity,
      dividend: d.dividend, buybacks: d.buybacks,
    }))),
    [enriched],
  );
  const irrRefPrice = enriched.find(d => d.year === irrYearsData[0]?.year)?.effPrice ?? null;
  const irrHorizonRaw = (irrEdits.horizon ?? IRR_DEFAULT_HORIZON);
  const irrHorizon    = Math.max(1, Math.min(irrHorizonRaw, irrYearsData.length));

  // ROE sostenible sugerido: el ROE proyectado del año de salida (sigue al horizonte
  // mientras no se edite).
  const irrDefaults = useMemo<IrrDefaults>(() => {
    const exitYear = irrYearsData[irrHorizon - 1]?.year;
    const roe = exitYear !== undefined ? roeOf(byYear, exitYear) : null;
    const first = enriched.find(d => d.year === irrYearsData[0]?.year);
    return {
      exitPe: 0, exitPeSource: "",          // sólo aplica a empresas (modo pe)
      sustRoe:   roe ?? IRR_DEFAULT_KE,
      roeSource: roe !== null ? `model ROE ${exitYear}E ${(roe * 100).toFixed(1)}%` : "no ROE in the model (= Ke)",
      entryPrice: irrRefPrice,
      entryLabel: first?.priceIsLive ? "Market" : "Model",
    };
  }, [irrYearsData, irrHorizon, byYear, enriched, irrRefPrice]);

  const irrInputs: IrrInputs = {
    horizon:         irrHorizon,
    exitPe:          0,
    sustRoe:         irrDefaults.sustRoe,
    growth:          IRR_DEFAULT_GROWTH,
    entryPrice:      irrDefaults.entryPrice,
    includeBuybacks: true,
    ke:              IRR_DEFAULT_KE,
    peStep:          0,
    roeStep:         IRR_DEFAULT_ROE_STEP,
    divOverrides:    {},
    baseOverrides:   {},
    ...irrEdits,
  };
  const irrMultiple = exitMultipleOf("pbv", irrInputs);
  const irrAsOf     = new Date();
  const irrResult   = computeModelIrr(irrYearsData, {
    horizon:         irrInputs.horizon,
    exitMultiple:    irrMultiple ?? 0,
    entryScale:      irrInputs.entryPrice !== null && irrRefPrice ? irrInputs.entryPrice / irrRefPrice : 1,
    includeBuybacks: irrInputs.includeBuybacks,
    asOf:            irrAsOf,
    divOverrides:    irrInputs.divOverrides,
    baseOverrides:   irrInputs.baseOverrides,
  });
  if (irrMultiple === null && irrYearsData.length > 0) irrResult.issue = "Ke ≤ g: the theoretical P/BV is undefined.";

  // ── DDM (dividendos + recompras proyectados, a Ke) ──────────────────────────
  // Todos los años proyectados con Net Income (el flujo puede faltar → 0). Flujo
  // terminal = payout del último año × Net Income del último año (pedido del usuario);
  // perpetuidad = TF × (1 + g) / (Ke − g). Payout = el del modelo; si no trae, dividendo / NI.
  const dcfCtx = useMemo<DcfContext>(() => {
    const projected = enriched.filter(d => d.isEst);
    const dividendOf = (y: number) => neg(fld(byYear, y, "dividend"));
    const years = dcfYears(projected.map(d => ({
      year: d.year,
      flow: d.controllingNetIncome === null ? null : divBuyback(byYear, d.year) ?? 0,
    })));
    const niOf     = (y: number) => fld(byYear, y, "controllingNetIncome");
    const payoutOf = (y: number) => fld(byYear, y, "payout") ?? divz(dividendOf(y), niOf(y));
    const lastYear = years.at(-1)?.year;
    const lastNi   = lastYear !== undefined ? niOf(lastYear) : null;
    const lastPay  = lastYear !== undefined ? payoutOf(lastYear) : null;
    const buybackOf = (y: number) => neg(fld(byYear, y, "buybacks"));
    const lastBb   = lastYear !== undefined ? buybackOf(lastYear) ?? 0 : 0;
    const first    = projected[0];
    const asOf     = new Date();
    const fx       = first ? fxRate(first.fxEop ?? null, snapshot?.header.currency ?? null, history?.listingCurrency ?? null) : null;
    return {
      currentYear: asOf.getFullYear(),
      asOf,
      closedYears: true,   // bancos: años calendario completos, sin fracciones de año
      years,
      // TF = payout × NI + recompras del último año proyectado
      terminalFor: (_g, lastFlow) => lastNi !== null && lastPay !== null ? lastPay * lastNi + lastBb : lastFlow,
      terminalSource: lastNi !== null && lastPay !== null
        ? `payout ${lastYear}E ${(lastPay * 100).toFixed(1)}% × net income ${lastYear}E ${Math.round(lastNi).toLocaleString("en-US")} + buybacks ${lastYear}E ${Math.round(lastBb).toLocaleString("en-US")}`
        : "dividends + buybacks of the last projected year (no payout / net income in the model)",
      niOf, payoutOf, buybackOf,
      bridgeFor: () => [],
      refMcap:   first?.effMarketCap ?? null,
      refPrice:  first?.effPrice ?? null,
      shares:    first?.shares ?? null,
      fxText:    fx ? `${fmtFxRate(fx.rate)} ${fx.pair}` : null,
    };
  }, [enriched, byYear, snapshot, history]);
  const dcfInputs: DcfInputs = {
    rate:            DCF_DEFAULT_KE,
    growth:          DCF_DEFAULT_GROWTH,
    rateStep:        DCF_DEFAULT_STEP,
    growthStep:      DCF_DEFAULT_STEP,
    includeCurrent:  false,
    fcffOverrides:   {},
    flowOverrides:   {},
    terminalFlow:    null,
    bridgeOverrides: {},
    ...dcfEdits,
  };
  const dcfResult = runDcf(dcfCtx, dcfInputs);

  // ── Blended: DDM + P/BV por ROE ─────────────────────────────────────────────
  // P/BV = (ROE LT − g) / (Ke − g) sobre el patrimonio controlador del año siguiente; Ke y g
  // son los del DDM. ROE LT sugerido = ROE del último año proyectado.
  const blendCtx = useMemo<BlendContext>(() => {
    const cur = new Date().getFullYear();
    const projected = enriched.filter(d => d.isEst);
    const bvRow = projected.find(d => d.year === cur + 1 && d.controllingEquity !== null)
      ?? projected.find(d => d.year > cur && d.controllingEquity !== null) ?? null;
    const lastNiYear = [...projected].reverse().find(d => d.controllingNetIncome !== null)?.year;
    const roe = lastNiYear !== undefined ? roeOf(byYear, lastNiYear) : null;
    const first = projected[0];
    return {
      bvYear:      bvRow?.year ?? null,
      bv:          bvRow?.controllingEquity ?? null,
      modelShares: bvRow?.shares ?? null,
      refMcap:     first?.effMarketCap ?? null,
      refPrice:    first?.effPrice ?? null,
      roeDefault:  roe,
      roeSource:   roe !== null ? `model ROE ${lastNiYear}E (last projected year)` : "No ROE in the model",
    };
  }, [enriched, byYear]);
  const blendInputs: BlendInputs = { ...BLEND_DEFAULTS, ...blendEdits };
  const blendResult = runBankBlend(blendCtx, blendInputs, dcfInputs.rate, dcfInputs.growth, dcfResult.price);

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
      No analyst model available for this bank.
    </div>
  );

  const { header }  = snapshot;
  const snapshots   = history!.snapshots;
  const livePrice   = history!.livePrice;          // precio de mercado usado en años proyectados
  const currentPrice = livePrice?.value ?? null;   // precio de mercado actual (el resaltado en verde)
  // Dos upsides para ver el cambio: al recomendar (vs precio del modelo) y hoy (vs precio de mercado).
  const upsideInitial = header.tp && initialPrice ? header.tp / initialPrice - 1 : null;
  const upsideCurrent = header.tp && currentPrice ? header.tp / currentPrice - 1 : null;
  const isLatest    = selectedDate === snapshots[0]?.header.updateDate;
  const now         = new Date().getFullYear();

  // Vista: resumida (3A + 3E) o detalle (todas las filas y años). El export sale completo.
  const viewYears = showDetail ? years : compactYears(years, now);
  const firstEst  = viewYears.find(y => y >= now);
  const viewRows  = (s: Section) => s.rows.filter(r => showDetail || !r.detail);
  // Separador más marcado entre el último año real y el primero proyectado.
  const colBorder = (yr: number) => yr === firstEst ? `2px solid ${C.HDR}` : `1px solid ${C.BDR}`;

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
    + `into the model's currency/scale.\n${now}E: ${fxNow.text}. ${fxNow.detail}`;
  // FX por año, sólo cuando es un tipo de cambio de verdad (las escalas 0.001 no se muestran).
  const fxOf = (yr: number) => fxRate(byYear.get(yr)?.fxEop ?? null, header.currency, history!.listingCurrency);
  const fxPair = viewYears.map(fxOf).find(r => r !== null)?.pair ?? null;
  const showConsFx = viewYears.some(yr => consensusFxRate(byYear.get(yr)?.fxConsensus ?? null) !== null);
  // Resumen: acciones y FX del año en curso (o el primero proyectado).
  const summaryRow    = byYear.get(now) ?? enriched.find(d => d.isEst) ?? null;
  const summaryShares = summaryRow?.shares ?? null;
  const summaryFxRate = fxRate(summaryRow?.fxEop ?? null, header.currency, history!.listingCurrency);
  const summaryFx = summaryFxRate
    ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtFxRate(summaryFxRate.rate)} <span style={{ fontWeight: 500, color: C.TXT2 }}>{summaryFxRate.pair}</span></span>
    : <span style={{ color: C.TXT2 }}>{readFxEop(summaryRow?.fxEop ?? null, header.currency, history!.listingCurrency).text}</span>;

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
        `/api/companies/${tickerPath(ticker)}/bank-model?updateDate=${selectedDate}`,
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
  // Misma grilla de celdas para ambos; el PDF la aplana al final vía exportRowsToPdf.
  function exportToExcel(format: "xlsx" | "pdf" = "xlsx") {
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
    // Turquesa al 16% ya compuesto sobre blanco (Excel no soporta alpha). Distinto de
    // F_POS a propósito: antes ambos eran B6FFE3 y una celda de precio vivo se veía
    // igual que una que le gana al consenso.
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

    const rows: XRow[] = [];

    const metaItems: [string, string][] = [
      ["Ticker Bloomberg", header.ticker],
      ["Recommendation",   header.recc ?? "—"],
      ["Initial recommendation price", initialPrice !== null ? fmtMoney(initialPrice) : "—"],
      ["TP",               header.tp   !== null ? fmtMoney(header.tp)   : "—"],
      ["Upside (initial)", upsideInitial !== null ? fmtPct(upsideInitial, true) : "—"],
      ["Current price",    currentPrice !== null ? `${fmtMoney(currentPrice)}${livePrice ? `  ·  ${fmtDate(livePrice.date)}` : ""}` : "—"],
      ["Upside (current)", upsideCurrent !== null ? fmtPct(upsideCurrent, true) : "—"],
      ["Thesis",           header.thesis ?? "—"],
      ["Analyst",          header.analyst ?? "—"],
      ["Updated",          header.updateDate],
    ];
    for (const [lbl, val] of metaItems) {
      rows.push([
        xc(lbl, { font: { bold: true, sz: 10 }, fill: F_GRAY, alignment: { horizontal: "left" } }),
        xc(val, { font: { sz: 10 }, fill: F_GRAY, alignment: { horizontal: "left" } }),
        ...Array.from({ length: Math.max(years.length - 1, 0) }, () => xc("", { fill: F_GRAY })),
      ]);
    }
    rows.push(Array.from({ length: 1 + years.length }, () => null));

    rows.push([
      xc(`CCY${ccySuffix(header.currency, header.unit)}`, {
        font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } }, fill: F_HDR,
        alignment: { horizontal: "left", vertical: "center" },
      }),
      ...years.map(yr => xc(`${yr}${yr >= now ? "E" : ""}`, {
        font: { bold: true, sz: 11, name: "Arial", color: { rgb: yr >= now ? "FFBB8D" : "FFFFFF" } },
        fill: F_HDR, alignment: { horizontal: "center", vertical: "center" },
      })),
    ]);

    for (const section of SECTIONS) {
      rows.push([
        xc(section.title.toUpperCase(), { font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } }, fill: F_HDR, alignment: { horizontal: "left" } }),
        ...Array.from({ length: years.length }, () => xc("", { fill: F_HDR })),
      ]);

      for (const row of section.rows) {
        const look      = lookOf(row);
        const isDerived = look === "sub";
        const isPlain   = look === "plain";
        const isVs      = look === "vs";
        const isCon     = row.kind === "consensus";
        const indent    = "  ".repeat(row.indent ?? 0);
        rows.push([
          xc(`${indent}${row.label}`, {
            font: { bold: !isDerived && !isVs && !isPlain, italic: isDerived || isVs, sz: 10, color: { rgb: isDerived || isVs ? "5A5A85" : isPlain || isCon ? "0D0D38" : "2044DC" } },
            fill: isDerived ? F_DRV : F_WHITE, alignment: { horizontal: "left" },
          }),
          ...years.map(yr => {
            const v = rowValue(row, yr, byYear, getConsensus);
            const isEst = (byYear.get(yr)?.isEst) ?? false;
            let text = "-";
            let fColor = "0D0D38";
            let cellFill = isDerived ? F_DRV : isEst ? F_EST : F_WHITE;
            if (isVs) {
              if (v !== null) {
                text = fmtPct(v, true);
                fColor = v > 0.001 ? "001EAF" : v < -0.001 ? "F8485E" : "0D0D38";
                cellFill = v > 0.001 ? F_POS : v < -0.001 ? F_NEG : F_WHITE;
              }
            } else {
              const r = renderCell(v, row.fmt, !!row.colorize);
              text = r.text;
              if (row.colorize) fColor = r.color === C.BLUE ? "001EAF" : r.color === C.RED ? "F8485E" : "0D0D38";
              // Precio vivo: mismo verde que en pantalla, para que se note que no es dato del modelo.
              if (row.key === "price" && byYear.get(yr)?.priceIsLive) { cellFill = F_LIVE; fColor = "0D0D38"; }
            }
            return xc(text, {
              font: { name: "Arial", sz: 10, bold: !isDerived && !isVs && !isPlain, italic: isDerived || isVs, color: { rgb: fColor } },
              fill: cellFill, alignment: { horizontal: "center" }, border: bdr(),
            });
          }),
        ]);
      }
    }

    if (kpiSections.length > 0) {
      rows.push([
        xc("KPI", { font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } }, fill: F_HDR }),
        ...Array.from({ length: years.length }, () => xc("", { fill: F_HDR })),
      ]);
      for (const { sectionName, kpis } of kpiSections) {
        rows.push([
          xc(sectionName.toUpperCase(), { font: { bold: true, sz: 9, color: { rgb: "FFFFFF" } }, fill: F_SUB }),
          ...Array.from({ length: years.length }, () => xc("", { fill: F_SUB })),
        ]);
        for (const { kpiName, byYear: kByYear } of kpis) {
          const hasPct = kpiName.includes("%");   // sólo '%' → azul + porcentaje
          const fmt: Fmt = hasPct ? "pct" : "money";
          rows.push([
            xc(kpiName, { font: { bold: true, sz: 10, color: { rgb: hasPct ? "001EAF" : "0D0D38" } }, fill: hasPct ? F_DRV : F_WHITE, alignment: { horizontal: "left" } }),
            ...years.map(yr => {
              const v = kByYear.get(yr) ?? null;
              const isEst = (byYear.get(yr)?.isEst) ?? false;
              const { text } = renderCell(v, fmt, false);
              return xc(text, {
                font: { name: "Arial", sz: 10, bold: true, color: { rgb: hasPct ? "001EAF" : "0D0D38" } },
                fill: hasPct ? F_DRV : isEst ? F_EST : F_WHITE, alignment: { horizontal: "center" }, border: bdr(),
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

    const ws: Record<string, unknown> = {};
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const cd = rows[r][c];
        if (cd !== null) ws[XLSX.utils.encode_cell({ r, c })] = cd;
      }
    }
    ws["!ref"]  = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: years.length } });
    ws["!cols"] = [{ wch: 40 }, ...years.map(() => ({ wch: 12 }))];
    ws["!views"] = [{ state: "frozen", xSplit: 1, ySplit: metaItems.length + 2 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    // Hojas de valoración (DDM y TIR) con los supuestos que hay en pantalla en este momento.
    const ccyLabel = ccySuffix(header.currency, header.unit);
    const title    = `${header.ticker} · model ${header.updateDate}`;
    if (dcfResult.flows.length > 0) {
      const steps   = [-2, -1, 0, 1, 2];
      const rates   = steps.map(k => dcfInputs.rate + k * dcfInputs.rateStep).filter(r => r > 0);
      const growths = steps.map(k => dcfInputs.growth + k * dcfInputs.growthStep);
      XLSX.utils.book_append_sheet(wb, buildDcfSheet({
        title, ccyLabel, mode: "ddm", asOf: dcfResult.asOf, closedYears: true,
        rate: dcfInputs.rate, growth: dcfInputs.growth, includeCurrent: dcfResult.stubYear !== null,
        terminalOverride:  dcfInputs.terminalFlow,
        terminalSuggested: dcfCtx.terminalFor(dcfInputs.growth, dcfResult.flows.at(-1)?.fullFlow ?? 0),
        flows: dcfResult.flows, lines: [],
        bridge: [],
        refMcap: dcfCtx.refMcap, refPrice: dcfCtx.refPrice,
        tv: dcfResult.tv, pvTv: dcfResult.pvTv, pvFlows: dcfResult.pvFlows, ev: dcfResult.ev,
        equity: dcfResult.equity, price: dcfResult.price, upside: dcfResult.upside,
        sens: { rates, growths, prices: rates.map(r => growths.map(g => r > g ? runDcf(dcfCtx, dcfInputs, r, g).price : null)) },
      }), "DDM");
    }
    if (irrResult.flows.length > 1) {
      XLSX.utils.book_append_sheet(wb, buildIrrSheet({
        title, ccyLabel, mode: "pbv", baseLabel: "Controlling Equity", asOf: irrAsOf,
        result: irrResult, years: irrYearsData, horizon: irrInputs.horizon,
        entryPrice: irrInputs.entryPrice, refPrice: irrRefPrice,
        entryScale: irrInputs.entryPrice !== null && irrRefPrice ? irrInputs.entryPrice / irrRefPrice : 1,
        includeBuybacks: irrInputs.includeBuybacks, ke: irrInputs.ke,
        exitPe: 0, sustRoe: irrInputs.sustRoe, growth: irrInputs.growth,
        divOverrides: irrInputs.divOverrides, baseOverrides: irrInputs.baseOverrides,
        sensRows: [-2, -1, 0, 1, 2]
          .map(k => irrInputs.sustRoe + k * irrInputs.roeStep)
          .map(roe => ({ label: `${(roe * 100).toFixed(1)}%`, mult: exitMultipleOf("pbv", irrInputs, roe) }))
          .filter((r): r is { label: string; mult: number } => r.mult !== null && r.mult > 0),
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
        padding: "12px 16px", background: "#F5F7FD",
        border: `1px solid ${C.BDR}`, borderRadius: 10,
      }}>
        {/* ── Left half: model info table + actions ── */}
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
        {/* Left: model info */}
        <ModelSummaryTable groups={[
          { title: "Recommendation", rows: [
              { label: "Ticker",          value: <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{header.ticker}</span> },
              { label: "Recommendation",  value: <ReccBadge recc={header.recc} /> },
              { label: "Target price",    value: header.tp !== null
                  ? <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtMoney(header.tp)}</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Analyst",         value: <span style={{ color: C.TXT, fontWeight: 600 }}>{header.analyst ?? "—"}</span> },
          ] },
          { title: "Price & upside to TP", rows: [
              { label: "Current price",   value: currentPrice !== null
                  ? <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6 }}>
                      <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtMoney(currentPrice)}</span>
                      {livePrice && <span style={{ fontSize: 10, color: C.TXT2, ...MONO }}>{fmtDate(livePrice.date)}</span>}
                    </span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Upside today",    value: <UpsidePill value={upsideCurrent} /> },
              { label: "Price at recommendation", value: initialPrice !== null
                  ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtMoney(initialPrice)}</span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Upside at recommendation", value: <UpsidePill value={upsideInitial} /> },
          ] },
          { title: "Valuation", rows: [
              { label: "DDM value",       value: dcfResult.price !== null
                  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtMoney(dcfResult.price)}</span>
                      <UpsidePill value={dcfResult.upside} />
                      <span style={{ fontSize: 10.5, color: C.TXT2, ...MONO }}>
                        Ke {(dcfInputs.rate * 100).toFixed(1)}% · g {(dcfInputs.growth * 100).toFixed(1)}%
                      </span>
                    </span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Blended value",   value: blendResult.price !== null
                  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 800, color: C.TXT, ...MONO }}>{fmtMoney(blendResult.price)}</span>
                      <UpsidePill value={blendResult.upside} />
                      <span style={{ fontSize: 10.5, color: C.TXT2, ...MONO }}>
                        DDM {Math.round(blendInputs.weightDcf * 100)}% · ROE {Math.round((1 - blendInputs.weightDcf) * 100)}%
                        {blendResult.pbv !== null && ` · P/BV ${blendResult.pbv.toFixed(2)}x`}
                      </span>
                    </span>
                  : <span style={{ color: C.TXT2 }}>—</span> },
              { label: "Shares outstanding", value: summaryShares !== null
                  ? <span style={{ fontWeight: 700, color: C.TXT, ...MONO }}>{fmtMoney(summaryShares)} mn</span>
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
                        background: C.BLUE, color: C.WHITE, fontWeight: 700, fontSize: 11, letterSpacing: "0.02em",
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
            defaultMetric="NI"
          />
        </div>
      </div>

      {revising && (
        <ReviseModelModal
          kind="bank"
          ticker={ticker}
          current={{ updateDate: header.updateDate, recc: header.recc, tp: header.tp, thesis: header.thesis }}
          onClose={() => setRevising(false)}
          onSaved={() => { setRevising(false); setReloadKey(k => k + 1); }}
        />
      )}

      {/* ── Actions: precio, ficha, versión y export ── */}
      <ModelActionBar
        kind="bank"
        ticker={ticker}
        price={livePrice && { value: fmtMoney(livePrice.value), date: fmtDate(livePrice.date) }}
        versions={snapshots.map(s => ({ value: s.header.updateDate, label: fmtDate(s.header.updateDate) }))}
        selectedVersion={selectedDate}
        onSelectVersion={setSelectedDate}
        onExport={exportToExcel}
        onDelete={isAdmin ? handleDeleteVersion : undefined}
        deleting={deleting}
        infoGroups={[
          // Fecha de la versión (destacada si >3 meses), contexto vs Fichas PDF y comentario.
          { label: "Model updated", node: <ModelUpdateInfo kind="bank" ticker={header.ticker} updateDate={header.updateDate} /> },
          { label: `Implied IRR (${irrHorizon}Y)`, node: irrResult.irr !== null
              ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 30 }}>
                  <span style={{
                    padding: "2px 10px", borderRadius: 4, fontWeight: 800, fontSize: 12, ...MONO,
                    background: irrResult.irr >= irrInputs.ke ? "rgba(0,30,175,0.12)" : "rgba(248,72,94,0.12)",
                    color: irrResult.irr >= irrInputs.ke ? C.GREEN : C.RED,
                  }}>{fmtPct(irrResult.irr)}</span>
                  {irrMultiple !== null && (
                    <span style={{ fontSize: 10.5, color: C.TXT2, ...MONO }}>exit P/BV {irrMultiple.toFixed(1)}x</span>
                  )}
                </span>
              : <span style={{ color: C.TXT2, fontSize: 12 }}>—</span> },
        ]}
      />

      {/* ── View toggle + TIR ─────────────────────────────────────────────── */}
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
              <span style={{ ...MONO, fontWeight: 800, opacity: 0.85 }}>· {fmtPct(irrResult.irr)}</span>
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
            DDM
            {dcfResult.price !== null && (
              <span style={{ ...MONO, fontWeight: 800, opacity: 0.85 }}>· {fmtMoney(dcfResult.price)}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowBlend(v => !v)}
            aria-pressed={showBlend}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              padding: "4px 12px", borderRadius: 5, cursor: "pointer",
              border: `1px solid ${C.ACC}`,
              background: showBlend ? C.ACC : C.WHITE,
              color:      showBlend ? C.WHITE : C.ACC,
              fontFamily: FONT_SECONDARY, fontWeight: 700, fontSize: 12.5, letterSpacing: "0.02em",
            }}
          >
            Blended DDM + ROE
            {blendResult.price !== null && (
              <span style={{ ...MONO, fontWeight: 800, opacity: 0.85 }}>· {fmtMoney(blendResult.price)}</span>
            )}
          </button>
        </div>
      </div>

      {showIrr && (
        <ModelIrrPanel
          mode="pbv"
          baseLabel="Controlling Equity"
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
          mode="ddm"
          inputs={dcfInputs}
          defaults={{ rate: DCF_DEFAULT_KE, growth: DCF_DEFAULT_GROWTH }}
          ctx={dcfCtx}
          result={dcfResult}
          onChange={patch => setDcfEdits(prev => ({ ...prev, ...patch }))}
          onReset={() => setDcfEdits({})}
          ccyLabel={ccySuffix(header.currency, header.unit)}
        />
      )}

      {showBlend && (
        <BankBlendPanel
          inputs={blendInputs}
          ctx={blendCtx}
          result={blendResult}
          ke={dcfInputs.rate}
          g={dcfInputs.growth}
          rateStep={dcfInputs.rateStep}
          dcfPrice={dcfResult.price}
          onChange={patch => setBlendEdits(prev => ({ ...prev, ...patch }))}
          onRates={patch => setDcfEdits(prev => ({ ...prev, ...patch }))}
          onReset={() => setBlendEdits({})}
          ccyLabel={ccySuffix(header.currency, header.unit)}
        />
      )}

      {/* ── TABLE ─────────────────────────────────────────────────────────── */}
      <div style={{ overflow: "clip", borderRadius: 10 }}>
      {/* Scroll propio en los dos ejes (ver ModelExplorer): sin alto máximo la fila de
          años no tiene contra qué pegarse y se pierde al bajar por la tabla. */}
      <div style={{ background: C.WHITE, overflow: "auto", maxHeight: "calc(100dvh - 120px)", padding: isPhone ? "0 4px 8px" : "0 12px 12px" }}>
        <table style={{ borderCollapse: "collapse", fontSize: 13, tableLayout: "fixed", width: "100%" }}>
          <thead>
            <tr>
              <th style={{
                ...labelSticky, position: "sticky", left: 0, top: 0, zIndex: 3,
                // Regla 1 — título principal: dark-blue, blanco, MAYÚSCULAS, Aptos Bold.
                padding: "7px 10px", background: C.HDR, color: C.WHITE, fontFamily: FONT_PRIMARY,
                fontWeight: 700, fontSize: 12, letterSpacing: "0.06em", textTransform: "uppercase", textAlign: "left",
              }}>
                CCY{ccySuffix(header.currency, header.unit)}
              </th>
              {viewYears.map(yr => {
                const isEst = yr >= now;
                return (
                  <th key={yr} style={{
                    ...yearColW, position: "sticky", top: 0, zIndex: 2,
                    padding: "7px 7px", textAlign: "center", background: C.HDR,
                    color: isEst ? "#FFBB8D" : C.WHITE, fontWeight: 700, fontSize: 14,
                    borderLeft: yr === firstEst ? `2px solid rgba(255,255,255,0.35)` : `1px solid rgba(255,255,255,0.10)`, ...MONO,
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

            {/* Una sección sin filas visibles (Cash Flow en la vista resumida) no se dibuja. */}
            {SECTIONS.filter(s => viewRows(s).length > 0).map(section => (
              <React.Fragment key={section.key}>
                <tr>
                  <td colSpan={viewYears.length + 1} style={{
                    ...labelSticky, position: "sticky", left: 0,
                    // Banda de sección en dark-blue (como la ficha); king-blue queda para KPI.
                    padding: "4px 10px", background: C.HDR, color: C.WHITE, fontFamily: FONT_SECONDARY,
                    fontWeight: 700, fontSize: 11.5, letterSpacing: "0.10em", textTransform: "uppercase",
                    maxWidth: "none", borderTop: "2px solid rgba(255,255,255,0.05)",
                  }}>
                    {section.title}
                  </td>
                </tr>

                {viewRows(section).map(row => {
                  const look      = lookOf(row);
                  const isDerived = look === "sub";
                  const isPlain   = look === "plain";
                  const isVs      = look === "vs";
                  const isCon     = row.kind === "consensus";
                  const rowBg     = isDerived ? C.DRV_BG : C.WHITE;
                  const paddingLeft = 10 + (row.indent ?? 0) * 14;
                  return (
                    <tr
                      key={row.key}
                      style={{ borderBottom: `1px solid ${C.BDR}` }}
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.04)"; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ""; }}
                    >
                      <td style={{
                        ...labelSticky, padding: CELL_PAD, paddingLeft,
                        background: rowBg,
                        fontFamily: FONT_SECONDARY,
                        color:      isDerived || isVs ? C.TXT2 : isCon || isPlain ? C.TXT : C.IND,
                        fontWeight: isDerived || isVs || isPlain ? 400 : 700,
                        fontStyle:  isDerived || isVs ? "italic" : "normal",
                        fontSize:   isDerived || isVs ? 12.5 : 13,
                      }}>
                        {row.label}
                      </td>

                      {viewYears.map(yr => {
                        const value = rowValue(row, yr, byYear, getConsensus);
                        const isEst = (byYear.get(yr)?.isEst) ?? false;
                        const cellBg = isDerived ? C.DRV_BG : !isVs && isEst ? C.EST_BG : C.WHITE;

                        if (isVs) {
                          const vstyle = vsConStyle(value);
                          return (
                            <td key={yr} style={{
                              ...yearColW, padding: CELL_PAD, textAlign: "center",
                              borderLeft: colBorder(yr), ...MONO, fontSize: 12.5,
                              background: cellBg, ...vstyle,
                            }}>
                              {value === null ? "-" : fmtPct(value, true)}
                            </td>
                          );
                        }

                        const { text, color } = renderCell(value, row.fmt, !!row.colorize);
                        // Precio vivo (price_range_52w) en años proyectados: verde, para
                        // distinguirlo del precio que dejó el analista en el modelo.
                        const liveCell = row.key === "price" && (byYear.get(yr)?.priceIsLive ?? false);
                        return (
                          <td key={yr} style={{
                            ...yearColW, padding: CELL_PAD, textAlign: "center",
                            background: liveCell ? C.LIVE_BG : cellBg,
                            color:      liveCell ? C.LIVE_TXT : color,
                            boxShadow:  liveCell ? `inset 0 -2px 0 ${C.LIVE_ACC}` : undefined,
                            fontWeight: isDerived || isPlain ? 400 : 600,
                            fontStyle:  isDerived ? "italic" : "normal",
                            fontSize:   isDerived ? 12.5 : 13,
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

            {/* ── KPI sections ────────────────────────────────────────────── */}
            {kpiSections.length > 0 && (
              <>
                <tr>
                  <td colSpan={viewYears.length + 1} style={{
                    ...labelSticky, position: "sticky", left: 0,
                    // Regla 1 — título principal del bloque KPI.
                    padding: "4px 10px", background: C.HDR, color: C.WHITE, fontFamily: FONT_PRIMARY,
                    fontWeight: 700, fontSize: 11.5, letterSpacing: "0.10em", textTransform: "uppercase",
                    maxWidth: "none", borderTop: "2px solid rgba(255,255,255,0.05)",
                  }}>
                    KPI
                  </td>
                </tr>

                {kpiSections.map(({ sectionName, kpis }) => (
                  <React.Fragment key={`kpisec-${sectionName}`}>
                    <tr>
                      <td colSpan={viewYears.length + 1} style={{
                        ...labelSticky, position: "sticky", left: 0,
                        padding: "3px 16px", background: C.SEC_SUB, color: C.WHITE, fontFamily: FONT_SECONDARY,
                        fontWeight: 700, fontSize: 11.5, letterSpacing: "0.08em", textTransform: "uppercase",
                        maxWidth: "none", borderTop: `1px solid rgba(255,255,255,0.07)`,
                      }}>
                        {sectionName}
                      </td>
                    </tr>

                    {kpis.map(({ kpiName, kpiOrder, byYear: kByYear }) => {
                      const hasPct = kpiName.includes("%");   // sólo '%' → azul + porcentaje
                      const fmt: Fmt = hasPct ? "pct" : "money";
                      return (
                        <tr
                          key={`kpi-${sectionName}-${kpiOrder}`}
                          style={{ borderBottom: `1px solid ${C.BDR}` }}
                          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.04)"; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ""; }}
                        >
                          <td style={{
                            ...labelSticky, padding: CELL_PAD, paddingLeft: 22,
                            background: hasPct ? C.DRV_BG : C.WHITE, fontFamily: FONT_SECONDARY,
                            color: C.IND, fontWeight: 700, fontSize: 13,
                          }}>
                            {kpiName}
                          </td>
                          {viewYears.map(yr => {
                            const v = kByYear.get(yr) ?? null;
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
