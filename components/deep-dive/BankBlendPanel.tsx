"use client";

import React from "react";
import { NumInput, Field, LinkBtn } from "@/components/deep-dive/ModelIrrPanel";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, TEXT, BORDER } from "@/lib/patriaTheme";

// Precio objetivo blended para bancos: DDM (panel DCF) + valoración por ROE.
//
//   P/BV objetivo   = (ROE LT − g) / (Ke − g)          (Gordon sobre el patrimonio)
//   Mkt cap ROE     = P/BV objetivo × Patrimonio controlador del año siguiente
//   Precio ROE      = Mkt cap ROE / acciones
//   Precio blended  = w × Precio DDM + (1 − w) × Precio ROE
//
// Ke y g son los mismos del DDM (editarlos acá mueve ambos). Las acciones salen de
// market cap actual / precio actual, en la escala del modelo: el mismo puente que usa el
// DDM para pasar de patrimonio a precio, así ambos precios son comparables.

export interface BlendInputs {
  weightDcf: number;          // 0..1, peso del DDM (el resto va al ROE)
  roeLt:     number | null;   // ROE de largo plazo editado; null = el sugerido
  roeStep:   number;          // paso de la sensibilidad (filas ROE)
}

export interface BlendContext {
  bvYear:     number | null;  // año del patrimonio (el siguiente al en curso)
  bv:         number | null;  // Patrimonio controlador de bvYear
  modelShares:number | null;  // acciones del modelo en bvYear (referencia)
  refMcap:    number | null;
  refPrice:   number | null;
  roeDefault: number | null;
  roeSource:  string;
}

export interface BlendResult {
  roe:        number | null;
  pbv:        number | null;
  targetMcap: number | null;
  shares:     number | null;
  roePrice:   number | null;
  dcfPrice:   number | null;
  price:      number | null;
  upside:     number | null;
  issue:      string | null;
}

export const BLEND_DEFAULTS: BlendInputs = { weightDcf: 0.5, roeLt: null, roeStep: 0.01 };

export function runBankBlend(ctx: BlendContext, i: BlendInputs, ke: number, g: number, dcfPrice: number | null): BlendResult {
  const roe    = i.roeLt ?? ctx.roeDefault;
  const shares = ctx.refMcap && ctx.refPrice ? ctx.refMcap / ctx.refPrice : null;
  let issue: string | null = null;
  let pbv: number | null = null;
  if (ke <= g) issue = "Ke ≤ g: el P/BV teórico no está definido.";
  else if (roe === null) issue = "Sin ROE de largo plazo.";
  else pbv = (roe - g) / (ke - g);
  if (!issue && ctx.bv === null) issue = `Sin patrimonio controlador ${ctx.bvYear ?? ""}E en el modelo.`;
  if (!issue && shares === null) issue = "Sin market cap / precio actual para obtener las acciones.";

  const targetMcap = pbv !== null && ctx.bv !== null ? pbv * ctx.bv : null;
  const roePrice   = targetMcap !== null && shares ? targetMcap / shares : null;
  const w = Math.min(1, Math.max(0, i.weightDcf));
  const price =
    w === 1 ? dcfPrice
    : w === 0 ? roePrice
    : dcfPrice !== null && roePrice !== null ? w * dcfPrice + (1 - w) * roePrice : null;
  const upside = price !== null && ctx.refPrice ? price / ctx.refPrice - 1 : null;
  return { roe, pbv, targetMcap, shares, roePrice, dcfPrice, price, upside, issue };
}

const C = {
  HDR: PATRIA.darkBlue, SUB: PATRIA.kingBlue, TXT: PATRIA.darkBlue, TXT2: TEXT.label, BDR: BORDER.base,
  POS: PATRIA.blue, NEG: PATRIA.pink, SOFT: "#F5F7FD",
};
const MONO: React.CSSProperties = { fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" };
const fmtInt   = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 0 }));
const fmtNum   = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 0 }));
const fmtPrice = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }));
const fmtPct   = (v: number | null, signed = false) => (v === null ? "—" : `${signed && v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`);
const fmtX     = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}x`);
const tone = (u: number | null) => u === null ? { color: C.TXT2, bg: "transparent" }
  : u >= 0 ? { color: C.POS, bg: "rgba(0,30,175,0.10)" } : { color: C.NEG, bg: "rgba(248,72,94,0.10)" };

interface Props {
  inputs:     BlendInputs;
  ctx:        BlendContext;
  result:     BlendResult;
  ke:         number;
  g:          number;
  rateStep:   number;
  dcfPrice:   number | null;
  onChange:   (patch: Partial<BlendInputs>) => void;
  /** Ke / g son los del DDM: se editan allá vía este callback. */
  onRates:    (patch: { rate?: number; growth?: number }) => void;
  onReset:    () => void;
  ccyLabel:   string;
}

export default function BankBlendPanel({ inputs, ctx, result, ke, g, rateStep, dcfPrice, onChange, onRates, onReset, ccyLabel }: Props) {
  const w  = inputs.weightDcf;
  const t  = tone(result.upside);
  const th: React.CSSProperties = { padding: "5px 8px", background: C.HDR, color: PATRIA.white, fontSize: 12, fontWeight: 700, textAlign: "center", ...MONO, whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "4px 8px", fontSize: 12.5, borderBottom: `1px solid ${C.BDR}`, color: C.TXT, fontWeight: 600, whiteSpace: "nowrap", ...MONO };

  const roeRows: { label: string; value: string; strong?: boolean; sub?: boolean }[] = [
    { label: "ROE largo plazo", value: fmtPct(result.roe) },
    { label: "Ke", value: fmtPct(ke) },
    { label: "g", value: fmtPct(g) },
    { label: "P/BV objetivo = (ROE − g) / (Ke − g)", value: fmtX(result.pbv), strong: true },
    { label: `× Patrimonio controlador ${ctx.bvYear ?? "—"}E`, value: fmtInt(ctx.bv) },
    { label: "= Market cap objetivo", value: fmtInt(result.targetMcap), strong: true },
    { label: "÷ Acciones (mkt cap / precio actual)", value: fmtNum(result.shares) },
    ...(ctx.modelShares !== null ? [{ label: `   Acciones del modelo ${ctx.bvYear}E (ref.)`, value: fmtNum(ctx.modelShares), sub: true }] : []),
    { label: "= Precio por ROE (LCCY)", value: fmtPrice(result.roePrice), strong: true },
    { label: "Upside", value: fmtPct(result.roePrice !== null && ctx.refPrice ? result.roePrice / ctx.refPrice - 1 : null, true) },
  ];
  const blendRows: { label: string; value: string; strong?: boolean }[] = [
    { label: `Precio DDM × ${fmtPct(w)}`, value: `${fmtPrice(dcfPrice)}  →  ${fmtPrice(dcfPrice !== null ? dcfPrice * w : null)}` },
    { label: `Precio ROE × ${fmtPct(1 - w)}`, value: `${fmtPrice(result.roePrice)}  →  ${fmtPrice(result.roePrice !== null ? result.roePrice * (1 - w) : null)}` },
    { label: "= Precio blended (LCCY)", value: fmtPrice(result.price), strong: true },
    { label: "Precio actual (LCCY)", value: fmtPrice(ctx.refPrice) },
    { label: "Upside", value: fmtPct(result.upside, true), strong: true },
  ];

  // Sensibilidad del precio por ROE: ROE LT (filas) × Ke (columnas).
  const steps = [-2, -1, 0, 1, 2];
  const roes  = result.roe !== null ? steps.map(k => result.roe! + k * inputs.roeStep) : [];
  const kes   = steps.map(k => ke + k * rateStep).filter(r => r > 0);
  const roePriceAt = (roe: number, k: number) =>
    k > g && ctx.bv !== null && result.shares ? ((roe - g) / (k - g)) * ctx.bv / result.shares : null;

  return (
    <div style={{ border: `1px solid ${C.BDR}`, borderRadius: 10, overflow: "hidden", background: PATRIA.white }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "8px 14px", background: C.HDR, color: PATRIA.white }}>
        <span style={{ fontFamily: FONT_PRIMARY, fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Precio blended · DDM + P/BV por ROE{ccyLabel}
        </span>
        <button type="button" onClick={onReset} style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.3)", color: PATRIA.white, borderRadius: 5, padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
          Restablecer
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "14px 14px 12px" }}>
        {/* Supuestos + resultado */}
        <div className="g-stack-md" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 16, alignItems: "start" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 14 }}>
            <Field label="Peso DDM / ROE" hint={`DDM ${fmtPct(w)} · ROE ${fmtPct(1 - w)}`}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <input type="range" min={0} max={100} step={5} value={Math.round(w * 100)}
                  onChange={e => onChange({ weightDcf: Number(e.target.value) / 100 })}
                  style={{ flex: 1, minWidth: 80, accentColor: PATRIA.kingBlue }} />
                <NumInput value={w * 100} onCommit={v => onChange({ weightDcf: Math.min(100, Math.max(0, v)) / 100 })} suffix="%" decimals={0} step={5} min={0} width={64} />
              </span>
            </Field>
            <Field label="Ke (mismo del DDM)" hint="Editarlo mueve también el DDM">
              <NumInput value={ke * 100} onCommit={v => onRates({ rate: v / 100 })} suffix="%" decimals={1} step={0.5} min={0.1} />
            </Field>
            <Field label="g (mismo del DDM)" hint="Editarlo mueve también el DDM">
              <NumInput value={g * 100} onCommit={v => onRates({ growth: v / 100 })} suffix="%" decimals={1} step={0.5} />
            </Field>
            <Field label="ROE largo plazo" hint={inputs.roeLt !== null
              ? <>Sugerido {fmtPct(ctx.roeDefault)} · <LinkBtn onClick={() => onChange({ roeLt: null })}>usar</LinkBtn></>
              : ctx.roeSource}>
              <NumInput value={result.roe === null ? null : result.roe * 100} edited={inputs.roeLt !== null}
                onCommit={v => onChange({ roeLt: v / 100 })} onClear={() => onChange({ roeLt: null })} suffix="%" decimals={1} step={0.5} />
            </Field>
            <Field label="Paso sensibilidad ROE" hint="Filas: base ± 1 y 2 pasos">
              <NumInput value={inputs.roeStep * 100} onCommit={v => onChange({ roeStep: v / 100 })} suffix="pp" decimals={1} step={0.25} min={0.1} />
            </Field>
          </div>

          <div style={{ minWidth: 210, padding: "12px 16px", borderRadius: 8, background: C.SOFT, border: `1px solid ${C.BDR}`, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: C.TXT2, letterSpacing: "0.04em", textTransform: "uppercase" }}>Precio blended (LCCY)</span>
            <span style={{ fontSize: 30, fontWeight: 800, color: C.TXT, lineHeight: 1.1, ...MONO }}>{fmtPrice(result.price)}</span>
            {result.upside !== null && (
              <span style={{ alignSelf: "flex-start", padding: "1px 8px", borderRadius: 4, fontSize: 12, fontWeight: 800, color: t.color, background: t.bg, ...MONO }}>
                {fmtPct(result.upside, true)} vs {fmtPrice(ctx.refPrice)}
              </span>
            )}
            <span style={{ fontSize: 11.5, color: C.TXT2, ...MONO }}>DDM {fmtPrice(dcfPrice)} · ROE {fmtPrice(result.roePrice)}</span>
            <span style={{ fontSize: 11.5, color: C.TXT2, ...MONO }}>P/BV objetivo {fmtX(result.pbv)}</span>
            {result.issue && <span style={{ fontSize: 11.5, color: C.NEG }}>{result.issue}</span>}
          </div>
        </div>

        {/* Puentes */}
        <div className="g-stack-md" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 16, alignItems: "start" }}>
          {[{ title: "VALORACIÓN POR ROE", rows: roeRows }, { title: "BLEND", rows: blendRows }].map(tbl => (
            <table key={tbl.title} style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr><th colSpan={2} style={{ ...th, textAlign: "left", fontFamily: FONT_PRIMARY, letterSpacing: "0.06em" }}>{tbl.title}</th></tr></thead>
              <tbody>
                {tbl.rows.map(r => {
                  const sub = "sub" in r && r.sub;
                  return (
                    <tr key={r.label}>
                      <td style={{ ...td, textAlign: "left", fontFamily: FONT_SECONDARY, fontWeight: r.strong ? 800 : 400, color: r.strong ? C.SUB : sub ? C.TXT2 : C.TXT, fontStyle: sub ? "italic" : undefined, background: r.strong ? C.SOFT : undefined, whiteSpace: "pre" }}>{r.label}</td>
                      <td style={{ ...td, textAlign: "right", fontWeight: r.strong ? 800 : 600, color: sub ? C.TXT2 : C.TXT, background: r.strong ? C.SOFT : undefined }}>{r.value}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
        </div>

        {/* Sensibilidad */}
        {roes.length > 0 && kes.length > 0 && (
          <div className="scroll-x">
            <table style={{ borderCollapse: "collapse", minWidth: 380 }}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: "left", fontFamily: FONT_PRIMARY, letterSpacing: "0.06em" }}>ROE \ Ke</th>
                  {kes.map((k, j) => <th key={j} style={th}>{fmtPct(k)}</th>)}
                </tr>
              </thead>
              <tbody>
                {roes.map((r, i) => (
                  <tr key={i}>
                    <td style={{ ...td, textAlign: "left", fontWeight: 700, color: C.SUB, background: i === 2 ? C.SOFT : undefined }}>{fmtPct(r)}</td>
                    {kes.map((k, j) => {
                      const p = roePriceAt(r, k);
                      const tt = tone(p !== null && ctx.refPrice ? p / ctx.refPrice - 1 : null);
                      const base = i === 2 && Math.abs(k - ke) < 1e-9;
                      return (
                        <td key={j} style={{ ...td, textAlign: "center", borderLeft: `1px solid ${C.BDR}`, color: tt.color, background: tt.bg, fontWeight: base ? 800 : 600, outline: base ? `2px solid ${C.HDR}` : undefined, outlineOffset: -2 }}>
                          {fmtPrice(p)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ margin: "6px 0 0", fontSize: 11, color: C.TXT2 }}>Precio por ROE (LCCY) con g {fmtPct(g)}. Azul = sobre el precio actual; rosado = bajo.</p>
          </div>
        )}

        <p style={{ margin: 0, fontSize: 11.5, color: C.TXT2, lineHeight: 1.5 }}>
          P/BV objetivo = (ROE − g) / (Ke − g), aplicado sobre el patrimonio controlador de {ctx.bvYear ?? "—"}E para llegar a un market cap objetivo;
          dividido por las acciones da el precio por ROE. Ke y g son los del DDM. El blended pondera ambos precios con el peso elegido.
          Las acciones salen de market cap actual / precio actual (misma escala del modelo que usa el DDM).
        </p>
      </div>
    </div>
  );
}
