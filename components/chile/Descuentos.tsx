"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { usePhone } from "@/lib/useBreakpoint";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { fxLooksWrong } from "@/lib/fxRange";
import { GROUP_RULE } from "./ssTokens";
import { calcHolding, type CalcHolding, type DctoListed, type DescuentosPayload } from "@/lib/descuentos";

// Chile → Descuentos: NAV y descuento de los holdings. Mismo look que Stock Selection y mismos
// datos (ver app/api/chile/descuentos). El cálculo vive en lib/descuentos.

const BORDER = "rgba(13,13,56,0.09)";
const SURFACE = "#F5F7FD";
const HOLDING_BG = "#E9ECFC";
const ALERT_BG = "#FDD5DA";
const GROUP_BORDER = `2px solid ${GROUP_RULE}`;

// ── Formatos (los de Stock Selection) ──
interface Cell { text: string; color?: string; title?: string; bg?: string }
const DASH: Cell = { text: "—", color: TEXT.disabled };
const NM: Cell = { text: "NM", color: TEXT.disabled };
const mn = (v: number | null): Cell =>
  v == null ? DASH : { text: Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1) };
const pct = (v: number | null): Cell => (v == null ? DASH : { text: `${(v * 100).toFixed(1)}%` });
const ret = (v: number | null | undefined): Cell =>
  v == null ? DASH : { text: `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`, color: v > 0.0005 ? PATRIA.blue : v < -0.0005 ? PATRIA.pink : TEXT.label };
const fmtDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

// ── Filas y columnas ──
interface Row {
  key: string; name: string; bbg: string | null; isHolding: boolean; title?: string;
  listed: DctoListed | null;
  mcap: number | null; debt: number | null; fv: number | null;
  pct: number | null; inv: number | null; weight: number | null;
  h?: { calc: CalcHolding; avg5y: number | null; upper: number | null; lower: number | null };
}
interface Col { id: string; label: string; render: (r: Row) => Cell }
interface Group { id: string; title: string; cols: Col[] }
const EMPTY: Cell = { text: "" };

const GROUPS: Group[] = [
  { id: "ret", title: "Precios y Retornos", cols: [
    { id: "price", label: "Precio", render: (r) => r.listed?.price == null ? (r.listed ? DASH : NM)
        : { text: r.listed.price.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }), title: r.listed.priceCcy ?? undefined } },
    { id: "m",   label: "Mes", render: (r) => ret(r.listed?.retMonth) },
    { id: "ytd", label: "YTD", render: (r) => ret(r.listed?.retYtd) },
    { id: "y",   label: "Año", render: (r) => ret(r.listed?.retYear) },
    { id: "5y",  label: "L5Y", render: (r) => ret(r.listed?.ret5y) },
  ] },
  { id: "val", title: "Valorización", cols: [
    { id: "mcap", label: "M. Cap",  render: (r) => mn(r.mcap) },
    { id: "dn",   label: "D. Neta", render: (r) => {
      if (r.listed?.bank) return NM;
      const c = mn(r.debt);
      return r.debt != null && r.listed?.debtSource === "balance"
        ? { ...c, text: `${c.text}*`, title: "Su ficha no trae el bloque Stock Selection: es la deuda neta del balance. En Stock Selection esta celda va vacía." } : c;
    } },
    { id: "fv",   label: "FV", render: (r) => (r.listed?.bank ? NM : mn(r.fv)) },
  ] },
  { id: "nav", title: "NAV", cols: [
    { id: "pct",   label: "Participación", render: (r) => (r.isHolding ? EMPTY : pct(r.pct)) },
    { id: "inv",   label: "Valor inv",     render: (r) => mn(r.inv) },
    { id: "w",     label: "% Activo",      render: (r) => (r.isHolding ? EMPTY : pct(r.weight)) },
    { id: "dnInd", label: "DN Ind",        render: (r) => (r.h ? mn(r.h.calc.dnInd) : EMPTY) },
    { id: "nav",   label: "NAV",           render: (r) => (r.h ? mn(r.h.calc.nav) : EMPTY) },
  ] },
  { id: "dcto", title: "Descuento", cols: [
    { id: "act", label: "Actual", render: (r) => {
      if (!r.h) return EMPTY;
      const { calc, upper, lower } = r.h;
      const rango = upper != null && lower != null ? `Rango de alerta: ${pct(lower).text} a ${pct(upper).text}` : undefined;
      if (!calc.alert) return { ...pct(calc.discount), title: rango };
      return { ...pct(calc.discount), bg: ALERT_BG, title: `Descuento ${calc.alert === "high" ? "sobre el umbral superior" : "bajo el umbral inferior"}. ${rango ?? ""}` };
    } },
    { id: "avg", label: "Prom 5Y", render: (r) => (r.h ? pct(r.h.avg5y) : EMPTY) },
  ] },
];
const PHONE_SUMMARY: Group = {
  id: "sum", title: "Resumen",
  cols: ["mcap", "inv", "w", "nav", "act"].map((id) => GROUPS.flatMap((g) => g.cols).find((c) => c.id === id)!),
};

function buildRows(data: DescuentosPayload, tc: number, cross: Record<string, number | null>) {
  return data.holdings.map((h) => {
    const calc = calcHolding(h, { tc, cross });
    const head: Row = {
      key: h.ticker, name: h.listed.name, bbg: h.listed.bbg, isHolding: true, listed: h.listed,
      title: `Send Dcto subida el ${fmtDate(h.updatedAt)}`,
      mcap: calc.mcap, debt: calc.debt, fv: calc.fv, pct: null, inv: calc.inv, weight: null,
      h: { calc, avg5y: h.avg5y, upper: h.upper, lower: h.lower },
    };
    const stakes: Row[] = h.stakes.map((s, i) => ({
      key: `${h.ticker}|${s.name}`, name: s.listed?.name ?? s.name, bbg: s.listed?.bbg ?? null, isHolding: false, listed: s.listed,
      title: s.isPrivate ? "Privada: M. Cap = Equity de la hoja Send Dcto" : undefined,
      pct: s.pct, ...calc.stakes[i],
    }));
    return { rows: [head, ...stakes], missing: calc.missing };
  });
}

// ── Input de FX: vacío = valor por defecto; se aplica con Enter o al salir ──
function FxInput({ label, def, defLabel, value, onChange, valid }: {
  label: string; def: number | null; defLabel: string; value: number | null; onChange: (v: number | null) => void; valid: (v: number) => boolean;
}) {
  const shown = value ?? def;
  const fmt = (v: number | null) => (v == null ? "" : String(Number(v.toFixed(4))));
  const [draft, setDraft] = useState<string | null>(null);
  const apply = () => {
    if (draft == null) return;
    const v = Number(draft.trim().replace(",", "."));
    if (draft.trim() && isFinite(v) && valid(v)) onChange(v === Number(fmt(def)) ? null : v);
    setDraft(null);
  };
  return (
    <div style={box}>
      <span style={boxLabel}>{label}</span>
      <input type="text" inputMode="decimal" aria-label={label} value={draft ?? fmt(shown)} onChange={(e) => setDraft(e.target.value)} onBlur={apply}
        onKeyDown={(e) => { if (e.key === "Enter") apply(); }} style={{ ...field, width: 64, textAlign: "right" }} />
      {value != null && def != null
        ? <button onClick={() => { setDraft(null); onChange(null); }} style={{ fontSize: 10.5, fontWeight: 700, color: PATRIA.kingBlue, background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" }}>volver a {fmt(def)}</button>
        : <span style={{ fontSize: 10.5, color: TEXT.muted }}>{def == null && value == null ? "ingresar" : value == null ? defLabel : "manual"}</span>}
    </div>
  );
}

export default function Descuentos() {
  const isPhone = usePhone();
  const [data, setData] = useState<DescuentosPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [period, setPeriod] = useState<string | null>(null); // "fy-q"; null = más reciente
  const [tcEdit, setTcEdit] = useState<number | null>(null); // null = FX de las fichas
  const [crossEdit, setCrossEdit] = useState<Record<string, number | null>>({});
  const [phoneView, setPhoneView] = useState(PHONE_SUMMARY.id);
  const reqId = useRef(0);

  // Los precios no se guardan: la vista abre sin ellos y se piden en vivo a Yahoo con el botón,
  // igual que en Stock Selection.
  const load = useCallback((key: string | null, withPrices: boolean) => {
    const id = ++reqId.current;
    setLoading(true); setError(false);
    const qs = new URLSearchParams();
    if (withPrices) qs.set("withPrices", "true");
    if (key) { const [fy, q] = key.split("-"); qs.set("fy", fy); qs.set("q", q); }
    fetch(`/api/chile/descuentos?${qs}`)
      .then((r) => r.json())
      .then((d: DescuentosPayload & { error?: string }) => { if (id !== reqId.current) return; if (d.error) setError(true); else setData(d); })
      .catch(() => { if (id === reqId.current) setError(true); })
      .finally(() => { if (id === reqId.current) setLoading(false); });
  }, []);
  useEffect(() => { load(null, false); }, [load]);

  const tc = tcEdit ?? data?.fx ?? 900;
  const blocks = useMemo(() => {
    if (!data) return [];
    const cross = Object.fromEntries(Object.entries(data.cross).map(([c, v]) => [c, crossEdit[c] ?? v]));
    return buildRows(data, tc, cross);
  }, [data, tc, crossEdit]);

  if (!data) {
    return error
      ? <div style={{ textAlign: "center", padding: 40, color: TEXT.muted, fontSize: 13 }}>No se pudo cargar Descuentos.
          <div><button onClick={() => load(period, false)} style={{ ...primaryBtn, marginTop: 10 }}>Reintentar</button></div></div>
      : <div className="flex items-center justify-center" style={{ padding: 60 }}>
          <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: "rgba(13,13,56,0.12)", borderTopColor: PATRIA.kingBlue }} /></div>;
  }

  const groups = isPhone ? [[PHONE_SUMMARY, ...GROUPS].find((g) => g.id === phoneView) ?? PHONE_SUMMARY] : GROUPS;
  const nCols = groups.reduce((n, g) => n + g.cols.length, 0);
  const warnings = data.withPrices ? blocks.filter((b) => b.missing.length) : [];

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 3, height: 22, background: PATRIA.kingBlue, borderRadius: 2 }} />
          <h2 style={{ fontSize: 16, fontWeight: 700, color: PATRIA.darkBlue, letterSpacing: "-0.02em", margin: 0 }}>Descuentos</h2>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={box}>
            <span style={boxLabel}>Período</span>
            <select aria-label="Período" value={period ?? `${data.selFy}-${data.selQ}`} disabled={loading}
              onChange={(e) => { setPeriod(e.target.value); load(e.target.value, data.withPrices); }} style={{ ...field, cursor: "pointer" }}>
              {data.periods.map((p) => <option key={p.label} value={`${p.fy}-${p.q}`}>{p.label}</option>)}
            </select>
          </div>
          <FxInput label="TC USD/CLP" def={data.fx} defLabel="FX fichas" value={tcEdit} onChange={setTcEdit} valid={(v) => !fxLooksWrong("CLP", v)} />
          {Object.keys(data.cross).sort().map((c) => (
            <FxInput key={c} label={`${c}/USD`} def={data.cross[c]} defLabel="Yahoo" value={crossEdit[c] ?? null}
              onChange={(v) => setCrossEdit((p) => ({ ...p, [c]: v }))} valid={(v) => v > 0} />
          ))}
          <button onClick={() => load(period, true)} disabled={loading} style={{ ...primaryBtn, opacity: loading ? 0.7 : 1 }}>
            <RefreshCw size={13} style={loading ? { animation: "spin 0.8s linear infinite" } : undefined} />
            {loading ? "Trayendo…" : data.withPrices ? "Actualizar precios" : "Traer precios (Yahoo)"}
          </button>
        </div>
      </div>

      {error && <div style={warnBox}>No se pudo actualizar. Se muestran los últimos datos cargados.</div>}
      {warnings.map((b) => (
        <div key={b.rows[0].key} style={warnBox}><b>{b.rows[0].name}</b>: sin NAV ni descuento, falta {b.missing.join(", ")}.</div>
      ))}

      <div style={{ fontSize: 10.5, color: TEXT.muted, marginBottom: 6 }}>
        Montos en USD mn{data.returnsAsOf ? ` · Retornos Bloomberg al ${fmtDate(data.returnsAsOf)}, L5Y anualizado` : ""}
        <span className="hide-phone"> · NAV = Σ valor inv − DN Ind · Descuento = M. Cap / NAV − 1 · Participaciones, privadas y Prom 5Y son los de la última hoja Send Dcto, en cualquier período</span>
      </div>

      {isPhone && (
        <div className="tab-rail" style={{ display: "flex", gap: 6, marginBottom: 8, paddingBottom: 2 }}>
          {[PHONE_SUMMARY, ...GROUPS].map((g) => {
            const on = groups[0].id === g.id;
            return <button key={g.id} onClick={() => setPhoneView(g.id)} className="keep-dense"
              style={{ padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer", border: `1px solid ${on ? PATRIA.kingBlue : BORDER}`, background: on ? PATRIA.kingBlue : "#fff", color: on ? "#fff" : TEXT.label }}>{g.title}</button>;
          })}
        </div>
      )}

      <div className={isPhone ? "no-fit" : "fit-width fit-desktop"} style={{ overflow: "auto", border: "1px solid rgba(13,13,56,0.18)", borderRadius: 8, background: "#fff" }}>
        <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 11, width: "100%" }}>
          <thead>
            <tr>
              <th rowSpan={isPhone ? 1 : 2} style={{ ...th, ...stick, textAlign: "left", background: PATRIA.darkBlue, color: "#fff" }}>Holdings</th>
              {!isPhone && groups.map((g, i) => (
                <th key={g.id} colSpan={g.cols.length} style={{ ...th, textAlign: "center", color: "#fff", background: i % 2 ? PATRIA.kingBlue : PATRIA.darkBlue, borderLeft: "2px solid rgba(255,255,255,0.55)" }}>{g.title}</th>
              ))}
              {isPhone && headCells(groups)}
            </tr>
            {!isPhone && <tr>{headCells(groups)}</tr>}
          </thead>
          <tbody>
            {blocks.map(({ rows }) => (
              <Fragment key={rows[0].key}>
                {rows.map((r) => {
                  const bg = r.isHolding ? HOLDING_BG : "#fff";
                  const top = r.isHolding ? GROUP_BORDER : undefined;
                  return (
                    <tr key={r.key} style={{ background: bg }}>
                      <td title={r.title} style={{ ...stick, background: bg, padding: r.isHolding ? "6px 8px" : "5px 8px 5px 18px", borderTop: top, borderBottom: `1px solid ${BORDER}`, whiteSpace: "nowrap", fontWeight: r.isHolding ? 700 : 500, color: PATRIA.darkBlue }}>
                        {r.isHolding && r.bbg
                          ? <Link href={`/companies?ticker=${encodeURIComponent(`${r.bbg} EQUITY`)}&tab=model`} style={{ color: PATRIA.kingBlue, textDecoration: "underline", textDecorationStyle: "dotted", textUnderlineOffset: 2 }}>{r.name}</Link>
                          : r.name}
                        <span className="hide-phone" style={{ marginLeft: 6, fontSize: 9, fontWeight: 400, color: TEXT.muted }}>{r.bbg ?? "privada"}</span>
                      </td>
                      {groups.map((g) => g.cols.map((c, i) => {
                        const out = c.render(r);
                        return (
                          <td key={c.id} title={out.title} style={{ padding: "5px 7px", textAlign: "right", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", fontSize: isPhone ? 12 : 10.5, color: out.color ?? PATRIA.darkBlue, fontWeight: r.isHolding ? 700 : 400, background: out.bg, borderTop: top, borderBottom: `1px solid ${BORDER}`, borderLeft: i === 0 ? GROUP_BORDER : undefined, whiteSpace: "nowrap" }}>{out.text}</td>
                        );
                      }))}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            {!blocks.length && <tr><td colSpan={1 + nCols} style={{ textAlign: "center", padding: 32, color: TEXT.muted, fontSize: 13 }}>Todavía no hay holdings cargados. Se suben con la macro SubirDcto.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function headCells(groups: Group[]) {
  return groups.flatMap((g, gi) => g.cols.map((c, i) => (
    <th key={c.id} style={{ ...th, textAlign: "right", color: PATRIA.kingBlue, background: gi % 2 ? HOLDING_BG : SURFACE, borderBottom: `2px solid ${PATRIA.darkBlue}`, borderLeft: i === 0 ? GROUP_BORDER : undefined }}>{c.label}</th>
  )));
}

const th: React.CSSProperties = { padding: "5px 7px", fontSize: 9.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", whiteSpace: "nowrap" };
const stick: React.CSSProperties = { position: "sticky", left: 0, zIndex: 2, borderRight: "1px solid rgba(13,13,56,0.20)" };
const box: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px", borderRadius: 6, border: `1px solid ${BORDER}`, background: SURFACE };
const boxLabel: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: TEXT.label };
const field: React.CSSProperties = { padding: "3px 6px", fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", border: `1px solid ${BORDER}`, borderRadius: 4, background: "#fff", color: PATRIA.darkBlue, outline: "none" };
const primaryBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: "#fff", background: PATRIA.kingBlue, border: "none" };
const warnBox: React.CSSProperties = { fontSize: 11.5, color: PATRIA.darkBlue, background: ALERT_BG, borderRadius: 6, padding: "6px 10px", marginBottom: 8 };
