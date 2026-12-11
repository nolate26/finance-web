"use client";

import React from "react";
import {
  buildFcff, computeModelDcf, dcfYears, yearsUntilEnd,
  type DcfResult, type DcfYearInput, type FcffField, type FcffLine, type FcffOverrides, type FcffYearInput,
} from "@/lib/modelDcf";
import { NumInput, Field, LinkBtn, without } from "@/components/deep-dive/ModelIrrPanel";
import UpsidePill from "@/components/deep-dive/UpsidePill";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, TEXT, BORDER } from "@/lib/patriaTheme";

// Cómo se arma el DCF (ver lib/modelDcf):
//   fcff → FCFF desde el EBIT a WACC; EV − deuda neta − minoritarios (empresas)
//   ddm  → dividendos + recompras a Ke; ya es patrimonio (bancos)
export type DcfMode = "fcff" | "ddm";

// ── Supuestos editables (los fija el explorer; el panel sólo los muestra/edita) ──
export interface DcfInputs {
  rate:            number;                  // WACC (fcff) o Ke (ddm), decimal
  growth:          number;                  // g de la perpetuidad, decimal
  rateStep:        number;                  // paso de la sensibilidad de la tasa
  growthStep:      number;                  // paso de la sensibilidad de g
  includeCurrent:  boolean;                 // sumar el año en curso como primer flujo
  flowOverrides:   Record<number, number>;  // [ddm]  año → flujo editado
  fcffOverrides:   FcffOverrides;           // [fcff] drivers editados por año
  terminalFlow:    number | null;           // flujo terminal editado; null = el sugerido
  bridgeOverrides: Record<string, number>;  // partida del puente (EV → patrimonio) editada
}

export interface DcfBridgeItem {
  key:   string;
  label: string;
  value: number | null;   // del modelo; se RESTA del EV
}

/** Todo lo que no es supuesto: datos del modelo, flujo terminal sugerido, puente y precio. */
export interface DcfContext {
  currentYear:    number;
  /** Fecha de valoración (hoy). */
  asOf:           Date;
  /** Años calendario cerrados: flujos completos con período 1, 2, 3… en vez de días / 365;
   *  la fecha de valoración pasa a ser el 31-dic previo al primer flujo. */
  closedYears?:   boolean;
  /** [fcff] Serie completa del modelo (históricos + proyectados), en orden. */
  fcffSeries?:    FcffYearInput[];
  /** [ddm] Flujos proyectados (dividendos + recompras). */
  years?:         DcfYearInput[];
  /** [ddm] Sólo para mostrar: Net Income, payout y recompras por año (TF = payout × NI + recompras del último año). */
  niOf?:          (year: number) => number | null;
  payoutOf?:      (year: number) => number | null;
  buybackOf?:     (year: number) => number | null;
  /** Flujo terminal sugerido para un g dado; `lastFlow` = flujo del último año (con ediciones). */
  terminalFor:    (g: number, lastFlow: number) => number | null;
  terminalSource: string;
  /** Partidas del puente al cierre de un año (deuda neta, minoritarios), con label SIN año
   *  (runDcf le agrega la fecha). Vacío en bancos. */
  bridgeFor:      (year: number) => DcfBridgeItem[];
  refMcap:        number | null;
  refPrice:       number | null;
  /** Sólo para mostrar cómo se arma el market cap: acciones (mn) y FX del analista. */
  shares?:        number | null;
  fxText?:        string | null;
}

export interface DcfRun extends DcfResult {
  asOf:        Date;
  /** Año en curso incluido como flujo parcial (null = el primer flujo es un año completo). */
  stubYear:    number | null;
  /** Parte ya corrida del año en curso (0..1); 0 si no hay año parcial. */
  elapsed:     number;
  lines:       FcffLine[];        // [fcff] toda la serie
  bridgeItems: DcfBridgeItem[];
}

/**
 * Corre el DCF con los supuestos del panel (tasa y g sobreescribibles para la sensibilidad).
 *
 * Con `ctx.closedYears` (empresas y bancos) el toggle sólo elige el primer año, que siempre
 * entra completo: sin él parte en el año siguiente (valorado al 31-dic del año en curso, con
 * la deuda neta de ese cierre); con él parte en el año en curso (valorado al 31-dic del año
 * anterior, con la deuda neta de ese cierre). Sin `closedYears`, valoración a hoy (días / 365)
 * y el año en curso entra sólo por la parte que queda.
 * Los años proyectados ya cerrados (modelo atrasado) no entran: su caja ya ocurrió.
 */
export function runDcf(ctx: DcfContext, i: DcfInputs, rate = i.rate, growth = i.growth): DcfRun {
  const cur   = ctx.currentYear;
  const keep  = (year: number) => year > cur || (i.includeCurrent && year === cur);
  const lines = ctx.fcffSeries ? buildFcff(ctx.fcffSeries, i.fcffOverrides) : [];
  const years = ctx.fcffSeries
    ? dcfYears(lines.filter(l => l.isEst && keep(l.year)).map(l => ({ year: l.year, flow: l.fcff })))
    : dcfYears((ctx.years ?? []).filter(y => keep(y.year)));

  const stubYear = !ctx.closedYears && years[0]?.year === cur ? cur : null;
  const asOf     = ctx.closedYears && years[0] ? new Date(years[0].year - 1, 11, 31) : ctx.asOf;
  const elapsed  = stubYear !== null ? 1 - Math.min(1, yearsUntilEnd(cur, ctx.asOf)) : 0;
  // Puente: deuda neta y minoritarios al cierre del año previo al primer flujo completo
  // (o del año en curso si entra parcial).
  const bridgeYear  = stubYear ?? (years[0]?.year ?? cur + 1) - 1;
  const bridgeItems = ctx.bridgeFor(bridgeYear)
    .map(b => ({ ...b, label: `${b.label} ${bridgeYear}${bridgeYear >= cur ? "E" : ""}` }));

  const last     = years.at(-1);
  // En fcff las ediciones ya vienen dentro del flujo; en ddm se editan los flujos directo.
  const flowOv   = ctx.fcffSeries ? undefined : i.flowOverrides;
  const lastFlow = last ? flowOv?.[last.year] ?? last.flow ?? 0 : 0;

  const result = computeModelDcf(years, {
    rate, growth, asOf, closedYears: ctx.closedYears,
    flowOverrides: flowOv,
    terminalFlow:  i.terminalFlow ?? ctx.terminalFor(growth, lastFlow),
    bridge:        bridgeItems.reduce((s, b) => s + (i.bridgeOverrides[b.key] ?? b.value ?? 0), 0),
    refMcap:       ctx.refMcap,
    refPrice:      ctx.refPrice,
  });
  return { ...result, asOf, stubYear, elapsed, lines, bridgeItems };
}

interface Props {
  mode:      DcfMode;
  inputs:    DcfInputs;
  defaults:  { rate: number; growth: number };
  ctx:       DcfContext;
  result:    DcfRun;
  onChange:  (patch: Partial<DcfInputs>) => void;
  onReset:   () => void;
  ccyLabel:  string;
}

const C = {
  HDR:  PATRIA.darkBlue,
  SUB:  PATRIA.kingBlue,
  TXT:  PATRIA.darkBlue,
  TXT2: TEXT.label,
  BDR:  BORDER.base,
  POS:  PATRIA.blue,
  NEG:  PATRIA.pink,
  SOFT: "#F5F7FD",
  EST:  "rgba(255,107,6,0.06)",
  TERM: "rgba(32,68,220,0.06)",
};
const MONO: React.CSSProperties = { fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" };

// Formato de planilla: negativos entre paréntesis.
const fmtAcc   = (v: number | null) => v === null ? "—"
  : v < 0 ? `(${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })})`
  : v.toLocaleString("en-US", { maximumFractionDigits: 0 });
const fmtInt   = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 0 }));
const fmtPrice = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }));
const fmtPct   = (v: number | null, signed = false) =>
  v === null ? "—" : `${signed && v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
const fmtX     = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}x`);
const fmtDate  = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const fmtShares = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 1 });

// Color de un precio implícito contra el precio actual (sensibilidad).
function upsideTone(u: number | null): { color: string; bg: string } {
  if (u === null) return { color: C.TXT2, bg: "transparent" };
  return u >= 0 ? { color: PATRIA.white, bg: C.POS } : { color: PATRIA.white, bg: C.NEG };
}

// Columna extra al final de la tabla: el valor terminal (perpetuidad).
const TERM = -1;

// Fila de la tabla de flujos: una celda por columna (año, o TERM).
interface GridRow {
  label:  string;
  cell:   (col: number) => React.ReactNode;
  look?:  "main" | "sub" | "total" | "pv";
  indent?: boolean;
}

export default function ModelDcfPanel({ mode, inputs, defaults, ctx, result, onChange, onReset, ccyLabel }: Props) {
  const rateLabel = mode === "fcff" ? "WACC" : "Ke";
  const flowYears = new Set(result.flows.map(f => f.year));
  const flowOf    = new Map(result.flows.map(f => [f.year, f]));
  const lastYear  = result.flows.at(-1)?.year;
  const lastDf    = result.flows.at(-1)?.df ?? null;
  const lastFlow  = result.flows.at(-1)?.fullFlow ?? 0;
  const suggestedTerminal = ctx.terminalFor(inputs.growth, lastFlow);
  const terminal  = inputs.terminalFlow ?? suggestedTerminal;
  const hasCurrent = mode === "fcff"
    ? !!ctx.fcffSeries?.some(y => y.isEst && y.year === ctx.currentYear)
    : !!ctx.years?.some(y => y.year === ctx.currentYear);
  const firstFlowYear = result.flows[0]?.year ?? null;

  // Columnas: hasta 3 años reales de referencia (fcff) + el año en curso si quedó fuera + años
  // de flujo + el valor terminal.
  const lineOf  = new Map(result.lines.map(l => [l.year, l]));
  const yearCols: number[] = mode === "fcff"
    ? [
        ...result.lines.filter(l => !l.isEst).slice(-3).map(l => l.year),
        ...result.lines.filter(l => l.isEst && (flowYears.has(l.year) || l.year === ctx.currentYear)).map(l => l.year),
      ]
    : [...(hasCurrent && !inputs.includeCurrent ? [ctx.currentYear] : []), ...result.flows.map(f => f.year)];
  yearCols.sort((a, b) => a - b);
  const cols = result.flows.length ? [...yearCols, TERM] : yearCols;

  // Sensibilidad: tasa (filas) × g (columnas), base ± 1 y 2 pasos → precio implícito.
  const steps   = [-2, -1, 0, 1, 2];
  const rates   = steps.map(k => inputs.rate + k * inputs.rateStep).filter(r => r > 0);
  const growths = steps.map(k => inputs.growth + k * inputs.growthStep);

  // ── Celdas editables ──────────────────────────────────────────────────────────
  const setFcff = (f: FcffField, year: number, v: number | null) => {
    const cur  = { ...(inputs.fcffOverrides[f] ?? {}) };
    if (v === null) delete cur[year]; else cur[year] = v;
    onChange({ fcffOverrides: { ...inputs.fcffOverrides, [f]: cur } });
  };
  const editAbs = (f: FcffField, year: number, value: number | null, edited?: boolean) => (
    <NumInput value={value} decimals={0} step={1} width={74} compact edited={edited}
      onCommit={v => setFcff(f, year, v)} onClear={() => setFcff(f, year, null)} />
  );
  const editPct = (f: FcffField, year: number, value: number | null, edited?: boolean) => (
    <NumInput value={value === null ? null : value * 100} decimals={1} step={0.1} width={62} compact edited={edited}
      onCommit={v => setFcff(f, year, v / 100)} onClear={() => setFcff(f, year, null)} suffix="%" />
  );
  const terminalInput = (
    <NumInput value={terminal} decimals={0} step={1} width={96} compact
      edited={inputs.terminalFlow !== null}
      onCommit={v => onChange({ terminalFlow: v })}
      onClear={() => onChange({ terminalFlow: null })} />
  );
  const isFlow = (y: number) => flowYears.has(y);
  const L = (y: number) => lineOf.get(y)!;
  // Celda de un año (TERM queda vacía salvo que la fila la defina).
  const yr = (fn: (y: number) => React.ReactNode, term: React.ReactNode = "") => (c: number) => (c === TERM ? term : fn(c));

  // ── Filas ─────────────────────────────────────────────────────────────────────
  const stubRows: GridRow[] = result.stubYear !== null ? [
    { label: "% of year remaining", look: "sub", indent: true, cell: yr(y => isFlow(y) ? fmtPct(flowOf.get(y)!.fraction) : "") },
    { label: "Flow to discount", look: "main", cell: yr(y => isFlow(y) ? fmtAcc(flowOf.get(y)!.flow) : "—") },
  ] : [];
  // Filas comunes al final: perpetuidad, factor de descuento y valor presente.
  const valueRows: GridRow[] = [
    { label: `Terminal value = TF × (1 + g) / (${rateLabel} − g)`, look: "main", cell: yr(() => "", fmtAcc(result.tv)) },
    { label: "Discount factor", look: "sub", cell: yr(y => flowOf.get(y)?.df.toFixed(3) ?? "—", lastDf?.toFixed(3) ?? "—") },
    { label: "Present value", look: "pv", cell: yr(y => { const f = flowOf.get(y); return f ? fmtAcc(f.pv) : "—"; }, fmtAcc(result.pvTv)) },
  ];
  const rows: GridRow[] = mode === "fcff" ? [
    { label: "Net Revenue", cell: yr(y => isFlow(y) ? editAbs("revenue", y, L(y).revenue, L(y).edited.revenue) : fmtAcc(L(y).revenue)) },
    { label: "EBIT Mg", look: "sub", indent: true, cell: yr(y => isFlow(y) ? editPct("ebitMg", y, L(y).ebitMg, L(y).edited.ebitMg) : fmtPct(L(y).ebitMg)) },
    { label: "EBIT", look: "main", cell: yr(y => fmtAcc(L(y).ebit)) },
    { label: "Tax rate", look: "sub", indent: true, cell: yr(y => isFlow(y) ? editPct("taxRate", y, L(y).taxRate, L(y).edited.taxRate) : fmtPct(L(y).taxRate)) },
    { label: "NOPAT = EBIT × (1 − t)", look: "main", cell: yr(y => fmtAcc(L(y).nopat)) },
    { label: "(+) D&A", cell: yr(y => fmtAcc(L(y).da)) },
    { label: "% of revenue", look: "sub", indent: true, cell: yr(y => isFlow(y) ? editPct("daPct", y, L(y).daPct, L(y).edited.daPct) : fmtPct(L(y).daPct)) },
    { label: "(−) Capex", cell: yr(y => fmtAcc(L(y).capex)) },
    { label: "% of revenue", look: "sub", indent: true, cell: yr(y => isFlow(y) ? editPct("capexPct", y, L(y).capexPct, L(y).edited.capexPct) : fmtPct(L(y).capexPct)) },
    { label: "x D&A", look: "sub", indent: true, cell: yr(y => fmtX(L(y).capexDa)) },
    { label: "(+) Asset sales", cell: yr(y => isFlow(y) ? editAbs("assetSales", y, L(y).assetSales, L(y).edited.assetSales) : fmtAcc(L(y).assetSales)) },
    { label: "(−) Change in WK", cell: yr(y => isFlow(y) ? editAbs("dwc", y, L(y).dwc, L(y).edited.dwc) : fmtAcc(L(y).dwc)) },
    { label: "FCFF  ·  terminal flow (TF)", look: "total", cell: yr(y => isFlow(y) ? fmtAcc(L(y).fcff) : "—", terminalInput) },
    ...stubRows,
    ...valueRows,
  ] : [
    ...(ctx.niOf ? [{ label: "Net income", cell: yr(y => isFlow(y) ? fmtAcc(ctx.niOf!(y)) : "—", lastYear !== undefined ? fmtAcc(ctx.niOf(lastYear)) : "—") } as GridRow] : []),
    ...(ctx.payoutOf ? [{ label: "× Payout", look: "sub", indent: true, cell: yr(y => isFlow(y) ? fmtPct(ctx.payoutOf!(y)) : "—", lastYear !== undefined ? fmtPct(ctx.payoutOf(lastYear)) : "—") } as GridRow] : []),
    ...(ctx.buybackOf ? [{ label: "(+) Buybacks", cell: yr(y => isFlow(y) ? fmtAcc(ctx.buybackOf!(y)) : "—", lastYear !== undefined ? fmtAcc(ctx.buybackOf(lastYear) ?? 0) : "—") } as GridRow] : []),
    { label: "Dividend + Buyback  ·  terminal flow (TF)", look: "total", cell: yr(y => {
      const f = flowOf.get(y);
      return f ? (
        <NumInput value={f.fullFlow} decimals={0} step={1} width={84} compact edited={f.edited}
          onCommit={v => onChange({ flowOverrides: { ...inputs.flowOverrides, [y]: v } })}
          onClear={() => onChange({ flowOverrides: without(inputs.flowOverrides, y) })} />
      ) : "—";
    }, terminalInput) },
    ...stubRows,
    ...valueRows,
  ];

  const th: React.CSSProperties = {
    padding: "5px 8px", background: C.HDR, color: PATRIA.white, fontSize: 12, fontWeight: 700,
    textAlign: "center", ...MONO, whiteSpace: "nowrap",
  };
  const tdBase: React.CSSProperties = {
    padding: "3px 6px", fontSize: 12.5, textAlign: "center", borderBottom: `1px solid ${C.BDR}`,
    color: C.TXT, fontWeight: 600, whiteSpace: "nowrap", ...MONO,
  };
  const rowStyle = (look: GridRow["look"]): { lbl: React.CSSProperties; td: React.CSSProperties } => {
    switch (look) {
      case "main":  return { lbl: { fontWeight: 800, color: C.TXT }, td: { fontWeight: 800 } };
      case "sub":   return { lbl: { fontStyle: "italic", fontWeight: 400, color: C.TXT2 }, td: { fontStyle: "italic", fontWeight: 400, color: C.TXT2 } };
      case "total": return { lbl: { fontWeight: 800, color: C.TXT, borderTop: `2px solid ${C.HDR}` }, td: { fontWeight: 800, borderTop: `2px solid ${C.HDR}` } };
      case "pv":    return { lbl: { fontWeight: 800, color: PATRIA.white, background: C.SUB }, td: { fontWeight: 800, color: PATRIA.white, background: C.SUB } };
      default:      return { lbl: { fontWeight: 600, color: C.TXT }, td: {} };
    }
  };

  const editedCount =
    Object.values(inputs.fcffOverrides).reduce((s, m) => s + Object.keys(m ?? {}).length, 0)
    + Object.keys(inputs.flowOverrides).length
    + Object.keys(inputs.bridgeOverrides).length + (inputs.terminalFlow !== null ? 1 : 0);

  // Puente valor → precio. Las partidas (deuda neta, minoritarios) son editables.
  type BridgeRow = { label: string; value: React.ReactNode; strong?: boolean; muted?: boolean };
  const bridgeRows: BridgeRow[] = [
    { label: `PV of flows (${result.flows.length} years)`, value: fmtInt(result.pvFlows) },
    { label: `PV of terminal value${result.tvShare !== null ? ` (${fmtPct(result.tvShare)} of total)` : ""}`, value: fmtInt(result.pvTv) },
    { label: mode === "fcff" ? "Enterprise value" : "Equity value", value: fmtInt(result.ev), strong: true },
    ...result.bridgeItems.map(b => ({
      label: `− ${b.label}`,
      value: (
        <NumInput value={inputs.bridgeOverrides[b.key] ?? b.value} decimals={0} step={1} width={110} compact
          edited={inputs.bridgeOverrides[b.key] !== undefined}
          onCommit={v => onChange({ bridgeOverrides: { ...inputs.bridgeOverrides, [b.key]: v } })}
          onClear={() => { const next = { ...inputs.bridgeOverrides }; delete next[b.key]; onChange({ bridgeOverrides: next }); }} />
      ),
    })),
    ...(result.bridgeItems.length ? [{ label: "Equity value", value: fmtInt(result.equity), strong: true }] : []),
    { label: "Current price (LCCY)", value: fmtPrice(ctx.refPrice) },
    ...(ctx.shares ? [{ label: "Shares outstanding (mn)", value: fmtShares(ctx.shares), muted: true }] : []),
    ...(ctx.fxText ? [{ label: "FX (analyst)", value: ctx.fxText, muted: true }] : []),
    { label: "Current market cap (model scale)", value: fmtInt(ctx.refMcap) },
    { label: "Implied price (LCCY)", value: fmtPrice(result.price), strong: true },
  ];

  return (
    <div style={{ border: `1px solid ${C.BDR}`, borderRadius: 10, overflow: "hidden", background: PATRIA.white }}>
      {/* Banda de título */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap",
        padding: "8px 14px", background: C.HDR, color: PATRIA.white,
      }}>
        <span style={{ fontFamily: FONT_PRIMARY, fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          {mode === "fcff" ? "DCF · FCFF discounted at WACC" : "DDM · Dividends + buybacks discounted at Ke"} · {result.flows.length} years + terminal value
        </span>
        <button type="button" onClick={onReset} style={{
          background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.3)", color: PATRIA.white,
          borderRadius: 5, padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
        }}>
          Reset assumptions
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "14px 14px 12px" }}>
        {/* ── 1. Supuestos + resultado ── */}
        <div className="g-stack-md" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 16, alignItems: "stretch" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 14, alignContent: "start" }}>
            <Field label={mode === "fcff" ? "WACC" : "Cost of equity (Ke)"} hint={
              Math.abs(inputs.rate - defaults.rate) > 1e-9
                ? <>Default {fmtPct(defaults.rate)} · <LinkBtn onClick={() => onChange({ rate: defaults.rate })}>use</LinkBtn></>
                : "Nominal, in the model's currency"
            }>
              <NumInput value={inputs.rate * 100} onCommit={v => onChange({ rate: v / 100 })} suffix="%" decimals={1} step={0.5} min={0.1} />
            </Field>

            <Field label="Terminal growth (g)" hint={
              Math.abs(inputs.growth - defaults.growth) > 1e-9
                ? <>Default {fmtPct(defaults.growth)} · <LinkBtn onClick={() => onChange({ growth: defaults.growth })}>use</LinkBtn></>
                : `Grows the ${lastYear ?? "last"}E terminal flow`
            }>
              <NumInput value={inputs.growth * 100} onCommit={v => onChange({ growth: v / 100 })} suffix="%" decimals={1} step={0.5} />
            </Field>

            {hasCurrent && (
              <Field label="First cash-flow year" hint={firstFlowYear === null ? undefined
                : result.stubYear !== null
                ? `Only the remaining ${fmtPct(1 - result.elapsed)} of ${result.stubYear} · valued today`
                : ctx.closedYears
                ? `${firstFlowYear} full year · valued at ${fmtDate(result.asOf)}`
                : `${firstFlowYear} full year · valued today`}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: C.TXT, padding: "5px 0" }}>
                  <input type="checkbox" checked={inputs.includeCurrent}
                    onChange={e => onChange({ includeCurrent: e.target.checked })} />
                  {ctx.closedYears ? `Start from ${ctx.currentYear}E` : `Include rest of ${ctx.currentYear}E`}
                </span>
              </Field>
            )}
          </div>

          {/* Resultado */}
          <div style={{
            minWidth: 220, padding: "12px 16px", borderRadius: 8, background: C.SOFT,
            border: `1px solid ${C.BDR}`, display: "flex", flexDirection: "column", gap: 7,
          }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: C.TXT2, letterSpacing: "0.04em", textTransform: "uppercase" }}>
              {mode === "fcff" ? "DCF" : "DDM"} price (LCCY)
            </span>
            <span style={{ fontSize: 30, fontWeight: 800, color: C.TXT, lineHeight: 1.1, ...MONO }}>
              {fmtPrice(result.price)}
            </span>
            {result.upside !== null && (
              <UpsidePill value={result.upside} size="lg" suffix={`vs ${fmtPrice(ctx.refPrice)} today`} />
            )}
            {result.tvShare !== null && (
              <span style={{ fontSize: 11.5, color: C.TXT2, ...MONO }}>Terminal value = {fmtPct(result.tvShare)} of value</span>
            )}
            {result.issue && <span style={{ fontSize: 11.5, color: C.NEG }}>{result.issue}</span>}
          </div>
        </div>

        {/* ── 2. Tabla de flujos (estilo planilla) ── */}
        {cols.length > 0 && (
          <div className="scroll-x">
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 160 + cols.length * 90 }}>
              <thead>
                {/* Período de descuento (1, 2, 3… con años cerrados), sólo en los años de flujo. */}
                <tr>
                  <th style={{ ...th, background: C.SOFT, color: C.TXT2, textAlign: "left", fontWeight: 600, fontSize: 11 }}>Discount period</th>
                  {cols.map(y => {
                    const p = y === TERM ? result.flows.at(-1)?.period : flowOf.get(y)?.period;
                    return (
                      <th key={y} style={{ ...th, background: y === TERM ? C.TERM : C.SOFT, color: C.SUB, fontSize: 11.5 }}>
                        {p?.toFixed(ctx.closedYears ? 0 : 2) ?? "—"}
                      </th>
                    );
                  })}
                </tr>
                <tr>
                  <th style={{ ...th, textAlign: "left", fontFamily: FONT_PRIMARY, letterSpacing: "0.06em" }}>{mode === "fcff" ? "DCF" : "DDM"}{ccyLabel}</th>
                  {cols.map(y => (
                    <th key={y} style={{
                      ...th, color: y === TERM ? PATRIA.white : y >= ctx.currentYear ? "#FFBB8D" : PATRIA.white,
                      background: y === TERM ? C.SUB : C.HDR,
                    }}>
                      {y === TERM ? `Terminal (${lastYear}E)` : `${y}${y >= ctx.currentYear ? "E" : ""}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const s = rowStyle(r.look);
                  return (
                    <tr key={idx}>
                      <td style={{ ...tdBase, textAlign: "left", fontFamily: FONT_SECONDARY, paddingLeft: r.indent ? 22 : 8, ...s.lbl }}>
                        {r.label}
                      </td>
                      {cols.map(y => (
                        <td key={y} style={{
                          ...tdBase, ...s.td,
                          background: s.td.background ?? (y === TERM ? C.TERM : isFlow(y) && !r.look ? C.EST : undefined),
                          borderLeft: y === TERM ? `2px solid ${C.SUB}` : undefined,
                        }}>
                          {r.cell(y)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {/* Cómo sale el valor terminal, con los números en pantalla. */}
            {lastYear !== undefined && result.tv !== null && (
              <div style={{
                marginTop: 8, padding: "8px 12px", borderRadius: 6, background: C.TERM,
                border: `1px solid rgba(32,68,220,0.18)`, fontSize: 12, color: C.TXT, lineHeight: 1.55,
              }}>
                <b>Terminal flow (TF) {fmtInt(terminal)}</b>
                {" "}= {inputs.terminalFlow !== null ? "edited by you" : ctx.terminalSource}.
                {" "}It is the steady-state flow after {lastYear}E; it becomes the terminal value:
                {" "}<span style={MONO}>{fmtInt(terminal)} × (1 + {fmtPct(inputs.growth)}) / ({fmtPct(inputs.rate)} − {fmtPct(inputs.growth)}) = <b>{fmtInt(result.tv)}</b></span>,
                {" "}discounted with the {lastYear} factor ({lastDf?.toFixed(3)}) → <b style={MONO}>{fmtInt(result.pvTv)}</b> today.
              </div>
            )}
            <p style={{ margin: "6px 0 0", fontSize: 11, color: C.TXT2 }}>
              {mode === "fcff"
                ? "Editable in cash-flow years: revenue, EBIT margin, tax rate, D&A and capex (% of revenue), asset sales, change in WK and the terminal flow. "
                : "Flows and the terminal flow are editable. "}
              Clear a cell to go back to the model value.
              {editedCount > 0 && <> · <b style={{ color: C.SUB }}>{editedCount} edited value{editedCount === 1 ? "" : "s"}</b></>}
            </p>
          </div>
        )}

        {/* ── 3. Puente valor → precio + sensibilidad ── */}
        <div className="g-stack-md" style={{ display: "grid", gridTemplateColumns: "minmax(0,360px) minmax(0,1fr)", gap: 16, alignItems: "start" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr><th colSpan={2} style={{ ...th, textAlign: "left", fontFamily: FONT_PRIMARY, letterSpacing: "0.06em" }}>FROM VALUE TO PRICE{ccyLabel}</th></tr>
            </thead>
            <tbody>
              {bridgeRows.map(r => (
                <tr key={r.label}>
                  <td style={{ ...tdBase, textAlign: "left", fontFamily: FONT_SECONDARY, fontWeight: r.strong ? 800 : 400,
                    color: r.strong ? C.SUB : r.muted ? C.TXT2 : C.TXT, background: r.strong ? C.SOFT : undefined,
                    paddingLeft: r.muted ? 18 : 6 }}>{r.label}</td>
                  <td style={{ ...tdBase, textAlign: "right", fontWeight: r.strong ? 800 : 600,
                    color: r.muted ? C.TXT2 : C.TXT, background: r.strong ? C.SOFT : undefined }}>{r.value}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...tdBase, textAlign: "left", fontFamily: FONT_SECONDARY, fontWeight: 800, color: C.SUB, background: C.SOFT }}>Upside</td>
                <td style={{ ...tdBase, textAlign: "right", background: C.SOFT }}><UpsidePill value={result.upside} size="sm" /></td>
              </tr>
            </tbody>
          </table>

          {rates.length > 0 && (
            <div className="scroll-x">
              <table style={{ borderCollapse: "collapse", minWidth: 380 }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left", fontFamily: FONT_PRIMARY, letterSpacing: "0.06em" }}>{rateLabel} \ g</th>
                    {growths.map((g, j) => <th key={j} style={th}>{fmtPct(g)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rates.map((r, i) => (
                    <tr key={i}>
                      <td style={{ ...tdBase, textAlign: "left", fontWeight: 700, color: C.SUB, background: Math.abs(r - inputs.rate) < 1e-9 ? C.SOFT : undefined }}>{fmtPct(r)}</td>
                      {growths.map((g, j) => {
                        const isBase = Math.abs(r - inputs.rate) < 1e-9 && Math.abs(g - inputs.growth) < 1e-9;
                        const res    = r > g ? runDcf(ctx, inputs, r, g) : null;
                        const t      = upsideTone(res?.upside ?? null);
                        return (
                          <td key={j} style={{
                            ...tdBase, borderLeft: `1px solid ${PATRIA.white}`, color: t.color, background: t.bg,
                            fontWeight: isBase ? 800 : 600, opacity: isBase ? 1 : 0.82,
                            outline: isBase ? `3px solid ${C.HDR}` : undefined, outlineOffset: -3,
                          }}>
                            {res ? fmtPrice(res.price) : "—"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginTop: 8, fontSize: 11, color: C.TXT2 }}>
                <span>Implied price (LCCY):
                  {" "}<b style={{ color: C.POS }}>blue = above</b> today's price, <b style={{ color: C.NEG }}>pink = below</b>.</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  Step {rateLabel}
                  <NumInput value={inputs.rateStep * 100} onCommit={v => onChange({ rateStep: v / 100 })} suffix="pp" decimals={1} step={0.25} min={0.1} width={56} compact />
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  Step g
                  <NumInput value={inputs.growthStep * 100} onCommit={v => onChange({ growthStep: v / 100 })} suffix="pp" decimals={1} step={0.25} min={0.1} width={56} compact />
                </span>
              </div>
            </div>
          )}
        </div>

        <p style={{ margin: 0, fontSize: 11.5, color: C.TXT2, lineHeight: 1.5 }}>
          {mode === "fcff"
            ? <>FCFF = EBIT × (1 − t) + D&A − Capex + Asset sales − ΔWK, discounted at WACC. Net debt and minorities are taken at the close of {result.stubYear ?? ((firstFlowYear ?? ctx.currentYear + 1) - 1)}.</>
            : <>Projected dividends + buybacks are discounted at Ke; terminal flow = last-year payout × net income + last-year buybacks. The result is already equity value (no net-debt bridge for banks).</>}
          {" "}{ctx.closedYears
            ? <>Full calendar years: valued at {fmtDate(result.asOf)}, flows discounted 1, 2, 3… years.</>
            : <>Valued today ({fmtDate(result.asOf)}): each flow falls on 31-Dec and is discounted by days / 365.</>}
          {" "}Implied price = current price × equity value / current market cap, in the model&apos;s scale.
        </p>
      </div>
    </div>
  );
}
