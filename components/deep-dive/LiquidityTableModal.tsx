"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Search, X } from "lucide-react";
import type { LiquidityRow } from "@/app/api/companies/liquidity/route";
import { countryName } from "@/lib/countryNames";
import { PATRIA, FONT_SECONDARY, TEXT, BORDER, SURFACE } from "@/lib/patriaTheme";

// Tabla comparativa de liquidez: se abre desde la tarjeta Liquidity del deep dive. Muestra
// todas las compañías con snapshot, filtrables por nombre, país e industria y ordenables por
// los tres plazos. El # es el puesto dentro de lo filtrado, según el plazo elegido.

type AdvKey = "adv5d" | "adv3m" | "adv6m";
const ADV: { key: AdvKey; label: string }[] = [
  { key: "adv5d", label: "5D" },
  { key: "adv3m", label: "3M" },
  { key: "adv6m", label: "6M" },
];

const SELECTED_BG = "#E1E9FF"; // opaco: la fila de la compañía abierta

// Dos decimales en todas: las small caps transan menos de USD 0.1M y las comas quedan alineadas.
const fmtMn = (v: number | null) =>
  v == null ? "—" : (v / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

interface Props {
  ticker?:  string;                       // compañía abierta en el deep dive: va destacada
  onSelect: (ticker: string) => void;
  onClose:  () => void;
}

export default function LiquidityTableModal({ ticker, onSelect, onClose }: Props) {
  const [rows,     setRows]     = useState<LiquidityRow[] | null>(null);
  const [error,    setError]    = useState(false);
  const [search,   setSearch]   = useState("");
  const [country,  setCountry]  = useState("");
  const [industry, setIndustry] = useState("");
  const [sortKey,  setSortKey]  = useState<AdvKey>("adv3m");
  const [desc,     setDesc]     = useState(true);
  const currentRef = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    fetch("/api/companies/liquidity")
      .then((r) => r.json())
      .then((d: { rows?: LiquidityRow[] }) => { if (d.rows) setRows(d.rows); else setError(true); })
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Al cargar, la compañía abierta queda a la vista.
  useEffect(() => { currentRef.current?.scrollIntoView({ block: "center" }); }, [rows]);

  const uniq = (pick: (r: LiquidityRow) => string | null) =>
    [...new Set((rows ?? []).map(pick).filter((v): v is string => !!v))];
  const countries  = uniq((r) => r.country).sort((a, b) => countryName(a).localeCompare(countryName(b)));
  const industries = uniq((r) => r.industry).sort((a, b) => a.localeCompare(b));

  // Ranking sobre país + industria; el buscador sólo recorta lo que se ve, así buscar una
  // compañía muestra su puesto real y no "1".
  const ranked = useMemo(() => {
    const list = (rows ?? []).filter((r) => (!country || r.country === country) && (!industry || r.industry === industry));
    // Sin dato siempre al final, en los dos sentidos.
    list.sort((a, b) => {
      const x = a[sortKey], y = b[sortKey];
      if (x == null || y == null) return Number(x == null) - Number(y == null) || a.nombre.localeCompare(b.nombre);
      return y - x || a.nombre.localeCompare(b.nombre);
    });
    const withData = list.filter((r) => r[sortKey] != null).length;
    return { total: withData, rows: list.map((r, i) => ({ ...r, rank: i < withData ? i + 1 : null })) };
  }, [rows, country, industry, sortKey]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? ranked.rows.filter((r) => `${r.nombre} ${r.ticker}`.toLowerCase().includes(q)) : ranked.rows;
    if (desc) return list;
    return [...list.filter((r) => r.rank != null).reverse(), ...list.filter((r) => r.rank == null)];
  }, [ranked, search, desc]);

  const current   = ranked.rows.find((r) => r.ticker === ticker);
  const sortLabel = ADV.find((a) => a.key === sortKey)!.label;
  const dates     = [...new Set((rows ?? []).map((r) => r.date))].sort();
  const filtered  = !!(search || country || industry);

  const sortBy = (k: AdvKey) => { if (k === sortKey) setDesc((d) => !d); else { setSortKey(k); setDesc(true); } };

  const control = (active: boolean): React.CSSProperties => ({
    padding: "7px 10px", borderRadius: 8, fontSize: 12, fontFamily: FONT_SECONDARY, outline: "none", maxWidth: "100%",
    background: active ? SURFACE.selected : SURFACE.subtle,
    border: `1px solid ${active ? "rgba(32,68,220,0.30)" : BORDER.base}`,
    color: active ? PATRIA.blue : TEXT.label,
  });

  return (
    <div onClick={onClose} className="modal-overlay"
      style={{ position: "fixed", inset: 0, zIndex: 2000, background: "rgba(13,13,56,0.55)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: "12px 16px" }}>
      <div onClick={(e) => e.stopPropagation()} className="modal-card" role="dialog" aria-modal="true" aria-label="Liquidity comparison"
        style={{ background: "#fff", borderRadius: 16, boxShadow: "0 32px 80px rgba(13,13,56,0.28)", width: "100%", maxWidth: 1200, height: "100%", display: "flex", flexDirection: "column", overflow: "hidden", fontFamily: FONT_SECONDARY }}>

        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, padding: "10px 20px", background: PATRIA.darkBlue, flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#fff" }}>Liquidity — Avg Daily Traded Value</div>
            <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.72)", marginTop: 3 }}>
              USD millions
              {dates.length > 0 && ` · As of ${dates.length === 1 ? fmtDate(dates[0]) : `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}`}`}
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: 8, background: "transparent", border: "1px solid rgba(255,255,255,0.25)", color: "#fff", cursor: "pointer", flexShrink: 0 }}>
            <X size={15} />
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 20px", borderBottom: `1px solid ${BORDER.base}`, flexShrink: 0 }}>
          <div style={{ position: "relative", flex: "1 1 180px" }}>
            <Search size={13} style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: TEXT.muted, pointerEvents: "none" }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search company or ticker…" aria-label="Search company"
              style={{ ...control(false), width: "100%", boxSizing: "border-box", paddingLeft: 28, color: TEXT.body }} />
          </div>
          <select value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country" style={control(!!country)}>
            <option value="">All countries</option>
            {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
          </select>
          <select value={industry} onChange={(e) => setIndustry(e.target.value)} aria-label="Industry" style={{ ...control(!!industry), width: 220 }}>
            <option value="">All industries</option>
            {industries.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
          {filtered && (
            <button onClick={() => { setSearch(""); setCountry(""); setIndustry(""); }}
              style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "7px 10px", borderRadius: 8, background: "transparent", border: "1px solid rgba(248,72,94,0.25)", color: PATRIA.pink, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
              <X size={11} /> Clear
            </button>
          )}
        </div>

        {rows && (
          <div style={{ padding: "5px 20px", fontSize: 11.5, color: TEXT.label, background: SURFACE.subtle, borderBottom: `1px solid ${BORDER.base}`, flexShrink: 0 }}>
            {visible.length} {visible.length === 1 ? "company" : "companies"}
            {current?.rank != null && <> · <b style={{ color: PATRIA.kingBlue }}>{current.nombre}</b> ranks <b style={{ color: TEXT.body }}>#{current.rank}</b> of {ranked.total} by {sortLabel}</>}
          </div>
        )}

        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          {error ? (
            <div style={{ padding: 40, textAlign: "center", fontSize: 13, color: PATRIA.pink }}>Could not load liquidity data</div>
          ) : !rows ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 48, fontSize: 13, color: TEXT.muted }}>
              <Loader2 size={15} style={{ animation: "spin 0.8s linear infinite" }} /> Loading…
            </div>
          ) : visible.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", fontSize: 13, color: TEXT.muted }}>No companies match your filters</div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, fontSize: 12, color: TEXT.body }}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: "right", width: 36 }}>#</th>
                  <th style={th}>Company</th>
                  <th style={th} className="hide-phone">Country</th>
                  <th style={th} className="hide-phone">Industry</th>
                  {ADV.map(({ key, label }) => {
                    const on = key === sortKey;
                    return (
                      <th key={key} aria-sort={on ? (desc ? "descending" : "ascending") : "none"} style={{ ...th, textAlign: "right", padding: 0 }}>
                        <button onClick={() => sortBy(key)} title={`Sort by average daily traded value, ${label}`}
                          style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 4, width: "100%", padding: "9px 12px", background: "none", border: "none", cursor: "pointer", font: "inherit", color: on ? PATRIA.kingBlue : "inherit" }}>
                          {label} {on && (desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const isCurrent = r.ticker === ticker;
                  return (
                    <tr key={r.ticker} ref={isCurrent ? currentRef : undefined} style={{ background: isCurrent ? SELECTED_BG : undefined }}>
                      <td style={{ ...td, textAlign: "right", color: TEXT.muted }}>{r.rank ?? "—"}</td>
                      <td style={td}>
                        <button onClick={() => onSelect(r.ticker)} title={`Open ${r.nombre}`}
                          style={{ padding: 0, background: "none", border: "none", cursor: "pointer", font: "inherit", fontWeight: 700, color: PATRIA.kingBlue, textAlign: "left" }}>
                          {r.nombre}
                        </button>
                        {/* En la misma línea que el nombre: filas de un renglón, más compañías a la vista. */}
                        <span style={{ marginLeft: 8, fontSize: 10, color: TEXT.muted }}>
                          {r.ticker.replace(/ EQUITY$/, "")}
                          <span className="phone-only">{r.country ? ` · ${countryName(r.country)}` : ""}</span>
                        </span>
                      </td>
                      <td style={{ ...td, color: TEXT.label }} className="hide-phone">{r.country ? countryName(r.country) : "—"}</td>
                      <td style={{ ...td, color: TEXT.label }} className="hide-phone">{r.industry ?? "—"}</td>
                      {ADV.map(({ key }) => (
                        <td key={key} style={{ ...td, textAlign: "right", whiteSpace: "nowrap", fontWeight: key === sortKey ? 700 : 400, color: r[key] == null ? TEXT.disabled : TEXT.body }}>
                          {fmtMn(r[key])}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

const th: React.CSSProperties = {
  position: "sticky", top: 0, zIndex: 1, background: "#F5F7FD", borderBottom: `1px solid ${BORDER.strong}`,
  padding: "9px 12px", textAlign: "left", fontSize: 10.5, fontWeight: 700, letterSpacing: "0.06em",
  textTransform: "uppercase", color: TEXT.label, whiteSpace: "nowrap",
};
const td: React.CSSProperties = {
  padding: "3px 12px", lineHeight: 1.35, borderBottom: `1px solid ${BORDER.subtle}`, fontVariantNumeric: "tabular-nums", verticalAlign: "middle",
};
