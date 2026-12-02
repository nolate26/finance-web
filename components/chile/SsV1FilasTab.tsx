"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Save, ChevronDown, ChevronRight, RefreshCw, Eye, EyeOff, Plus, X } from "lucide-react";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { OVERRIDE_FIELDS } from "@/lib/ssOverrideFields";
import { norm } from "@/lib/ssHomologacion";
import { normBBG } from "@/lib/bbg";
import type { SsRowStatus, RowStatus, FichaHuerfana, SsRowIssue } from "@/app/api/admin/ss-rows/route";
import type { EmpresaAdminRow } from "@/app/api/admin/empresas/route";

// ── Pestaña "Filas del Stock Selection" ─────────────────────────────────────────
// Una línea por compañía del universo (stock_selection_orden + sembradas, lib/ssUniverse) con
// el motivo por el que se ve o no se ve.
// Es la respuesta al modo de falla silencioso de la vista: sin esto, una compañía que no
// homologa simplemente no aparece y no hay dónde enterarse de que existe.

const TEXT1 = PATRIA.darkBlue;
const TEXT2 = TEXT.label;
const TEXT3 = TEXT.muted;
const BORDER = "rgba(13,13,56,0.09)";
const NAVY = PATRIA.darkBlue;
const INK = PATRIA.kingBlue;
const SURFACE = "#F5F7FD";
const ZEBRA = "#F5F7FD";
const POS = PATRIA.blue;
const NEG = PATRIA.pink;
const WARN = PATRIA.orange;
const NUMF: React.CSSProperties = { fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" };

const STATUS_META: Record<RowStatus, { label: string; color: string; bg: string; hint: string }> = {
  ok: { label: "OK", color: POS, bg: "rgba(0,30,175,0.08)", hint: "Se ve en la tabla y todas sus series tienen retorno." },
  "sin-homologacion": { label: "Sin homologar", color: NEG, bg: "rgba(248,72,94,0.12)", hint: "No existe en empresas_industrias_v2 → la vista la descarta en silencio. Se crea en Database Tables, con este mismo nombre." },
  oculta: { label: "Oculta", color: TEXT3, bg: "rgba(13,13,56,0.07)", hint: "Ocultada a mano. Los datos siguen intactos." },
  "sin-retornos": { label: "Sin retornos", color: WARN, bg: "rgba(255,107,6,0.12)", hint: "Se ve, pero alguna serie no tiene retorno cargado en el snapshot." },
  sembrada: { label: "Sembrada", color: INK, bg: "rgba(32,68,220,0.10)", hint: "No está en el orden: se ve sólo en los trimestres donde tiene valores cargados a mano. Sumala al orden (Orden y secciones) para que quede fija." },
};

interface FilasPayload {
  rows: SsRowStatus[];
  counts: { total: number; ok: number; sinHomologacion: number; ocultas: number; sinRetornos: number; sembradas: number; conProblemas: number };
  fichasHuerfanas: FichaHuerfana[];
  snapshotRows: number;
  unusedReturns: string[];
}

type Filtro = RowStatus | "all" | "problemas";

const ISSUE_COLOR: Record<SsRowIssue["level"], string> = { error: NEG, warn: WARN, info: TEXT3 };

/** Período activo de la vista — los datos iniciales se guardan contra ese trimestre. */
export interface PeriodoActivo { fy: number; q: number; label: string }

export default function SsV1FilasTab({ onSourceChanged, periodo }: { onSourceChanged: () => void; periodo: PeriodoActivo | null }) {
  const [data, setData] = useState<FilasPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filtro>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [showUnused, setShowUnused] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    fetch("/api/admin/ss-rows")
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Error al cargar"); return d as FilasPayload; })
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const toggleHidden = (r: SsRowStatus) => {
    const hide = !r.hidden;
    // Al ocultar se pide motivo: dentro de un mes nadie se acuerda por qué faltaba una fila.
    const reason = hide ? window.prompt(`Ocultar "${r.company}" de la vista.\n\nMotivo (opcional, queda en la bitácora):`, "") : null;
    if (hide && reason === null) return; // canceló
    setBusy(r.key);
    fetch("/api/admin/ss-rows", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company: r.company, hidden: hide, reason }),
    })
      .then(async (res) => { const j = await res.json(); if (!res.ok) throw new Error(j.error || "Error"); })
      .then(() => { load(); onSourceChanged(); })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(null));
  };

  // Ficha fuera del orden → sumarla con su nombre de la maestra (el mismo que usaría la vista).
  const sumarHuerfana = (f: FichaHuerfana) => {
    if (!f.nombre) return;
    setBusy(f.ticker); setError(null);
    fetch("/api/admin/ss-rows", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company: f.nombre }),
    })
      .then(async (res) => { const j = await res.json(); if (!res.ok) throw new Error(j.error || "No se pudo sumar"); })
      .then(() => { load(); onSourceChanged(); })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(null));
  };

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) =>
      (filter === "all" || r.status === filter ||
        (filter === "problemas" && r.issues.some((i) => i.level !== "info"))) &&
      (!term || r.company.toLowerCase().includes(term) || (r.tickerBBG ?? "").toLowerCase().includes(term)),
    );
  }, [data, q, filter]);

  const th: React.CSSProperties = { padding: "6px 8px", textAlign: "left", fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#fff", background: NAVY, whiteSpace: "nowrap", position: "sticky", top: 0, zIndex: 2 };
  const td: React.CSSProperties = { padding: "5px 8px", borderBottom: `1px solid ${BORDER}`, fontSize: 11, color: TEXT1, verticalAlign: "middle" };
  const chip = (active: boolean, color: string, bg: string): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", borderRadius: 5, fontSize: 10.5, fontWeight: 700,
    border: `1px solid ${active ? color : BORDER}`, background: active ? bg : "#fff", color: active ? color : TEXT2, cursor: "pointer",
  });

  const c = data?.counts;
  return (
    <div style={{ padding: "10px 12px 12px" }}>
      {/* Los contadores son el filtro: el número que te preocupa es el botón que te lleva ahí. */}
      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", marginBottom: 8 }}>
        <button onClick={() => setFilter("all")} style={chip(filter === "all", INK, "rgba(32,68,220,0.08)")}>Todas {c ? c.total : "—"}</button>
        <button onClick={() => setFilter("ok")} style={chip(filter === "ok", POS, STATUS_META.ok.bg)}>OK {c ? c.ok : "—"}</button>
        <button onClick={() => setFilter("sin-homologacion")} style={chip(filter === "sin-homologacion", NEG, STATUS_META["sin-homologacion"].bg)}>
          Sin homologar {c ? c.sinHomologacion : "—"}
        </button>
        <button onClick={() => setFilter("sin-retornos")} style={chip(filter === "sin-retornos", WARN, STATUS_META["sin-retornos"].bg)}>
          Sin retornos {c ? c.sinRetornos : "—"}
        </button>
        <button onClick={() => setFilter("oculta")} style={chip(filter === "oculta", TEXT2, STATUS_META.oculta.bg)}>Ocultas {c ? c.ocultas : "—"}</button>
        <button onClick={() => setFilter("problemas")} title="Filas con algún aviso: nombre ambiguo, sin ficha, serie faltante…"
          style={chip(filter === "problemas", NEG, "rgba(248,72,94,0.10)")}>
          Con avisos {c ? c.conProblemas : "—"}
        </button>
        {!!c?.sembradas && (
          <button onClick={() => setFilter("sembrada")} style={chip(filter === "sembrada", INK, STATUS_META.sembrada.bg)}>Sembradas {c.sembradas}</button>
        )}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "1 1 150px", minWidth: 130, padding: "5px 9px", borderRadius: 6, background: SURFACE, border: `1px solid ${BORDER}` }}>
          <Search size={12} color={TEXT3} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…"
            style={{ border: "none", outline: "none", fontSize: 12, color: TEXT1, background: "transparent", width: "100%" }} />
        </div>
        {/* Suma a la vista una empresa que ya existe en la maestra. Crearla es otra cosa:
            eso se hace en Database Tables. */}
        <button onClick={() => setAdding(true)}
          style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "5px 11px", fontSize: 11, fontWeight: 700, borderRadius: 6, border: "none", background: INK, color: "#fff", cursor: "pointer" }}>
          <Plus size={12} /> Sumar compañía
        </button>
        <button onClick={load} title="Recargar" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, border: `1px solid ${BORDER}`, background: "#fff", color: NAVY, cursor: "pointer" }}>
          <RefreshCw size={13} style={loading ? { animation: "spin 0.8s linear infinite" } : undefined} />
        </button>
      </div>

      {error && <div style={{ fontSize: 12, color: NEG, fontWeight: 600, marginBottom: 8 }}>{error}</div>}

      {/* Fichas cargadas que no son de ninguna compañía del orden: la vista NO las muestra. */}
      {!!data?.fichasHuerfanas.length && (
        <div style={{ marginBottom: 10, border: `1px solid ${WARN}`, borderRadius: 6, background: "rgba(255,107,6,0.06)", padding: "8px 10px" }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: TEXT1, marginBottom: 3 }}>
            {data.fichasHuerfanas.length} ficha{data.fichasHuerfanas.length === 1 ? "" : "s"} cargada{data.fichasHuerfanas.length === 1 ? "" : "s"} fuera del orden
          </div>
          <div style={{ fontSize: 10.5, color: TEXT2, marginBottom: 6, lineHeight: 1.5 }}>
            Subiste su ficha pero no están en Orden y secciones, así que Stock Selection no las muestra (siguen en Last Ficha y Resumen de Resultados).
            Si las querés en la tabla, sumalas; si la ficha sobra, se borra en la pestaña <strong>Fichas</strong>.
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {data.fichasHuerfanas.map((f) => (
              <span key={f.ticker} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 4px 3px 8px", borderRadius: 5, background: "#fff", border: `1px solid ${BORDER}`, fontSize: 10.5 }}>
                <strong style={{ color: TEXT1 }}>{f.nombre ?? "—"}</strong>
                <span style={{ color: TEXT3, ...NUMF }}>{f.ticker.replace(/\s+EQUITY$/i, "")} · al {f.lastPeriod}</span>
                <button onClick={() => sumarHuerfana(f)} disabled={!f.nombre || busy === f.ticker}
                  title={f.nombre ? `Sumar "${f.nombre}" al orden (sección Otros)` : "El ticker no está en la maestra"}
                  style={{ display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 7px", fontSize: 9.5, fontWeight: 700, borderRadius: 4, border: "none", background: f.nombre ? INK : "rgba(13,13,56,0.18)", color: "#fff", cursor: f.nombre && busy !== f.ticker ? "pointer" : "default" }}>
                  <Plus size={9} /> Sumar
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ overflow: "auto", maxHeight: 460, border: `1px solid ${BORDER}`, borderRadius: 6 }}>
        <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%" }}>
          <thead>
            <tr>
              <th style={th}>Compañía</th>
              <th style={th}>Estado</th>
              <th style={th}>Ticker BBG</th>
              <th style={th}>Retornos por serie</th>
              <th style={th}>Ficha · Modelo</th>
              <th style={th}>Diagnóstico</th>
              <th style={{ ...th, textAlign: "right" }}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const m = STATUS_META[r.status];
              return (
                <tr key={r.key} style={{ background: i % 2 === 0 ? "#fff" : ZEBRA, opacity: r.hidden ? 0.6 : 1 }}>
                  <td style={{ ...td, fontWeight: 600, whiteSpace: "nowrap" }}>
                    {r.company}
                    {r.dual && <span style={{ marginLeft: 5, fontSize: 8.5, fontWeight: 700, color: INK, background: "rgba(32,68,220,0.10)", borderRadius: 3, padding: "1px 4px" }}>A/B</span>}
                    <div style={{ fontSize: 9, color: TEXT3, fontWeight: 400, ...NUMF }}>
                      {r.seeded ? "fuera del orden — sólo por valores manuales" : r.seccion}
                    </div>
                  </td>
                  <td style={td}>
                    <span title={m.hint} style={{ display: "inline-block", fontSize: 9.5, fontWeight: 700, color: m.color, background: m.bg, border: `1px solid ${m.color}`, borderRadius: 4, padding: "1px 6px", whiteSpace: "nowrap" }}>
                      {m.label}
                    </span>
                    {r.hiddenReason && <div style={{ fontSize: 9, color: TEXT3, marginTop: 2 }}>{r.hiddenReason}</div>}
                  </td>
                  <td style={{ ...td, ...NUMF, fontSize: 10.5, whiteSpace: "nowrap", color: r.tickerBBG ? TEXT1 : NEG }}>{r.tickerBBG ?? "— sin fila —"}</td>
                  <td style={td}>
                    {/* Una pastilla por serie: distingue "no hay fila en el snapshot" de
                        "hay fila pero llegó vacía", que son dos problemas distintos. */}
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {r.series.map((s) => {
                        const col = s.hasAnyReturn ? POS : s.hasReturnRow ? WARN : NEG;
                        const txt = s.hasAnyReturn ? "✓" : s.hasReturnRow ? "vacía" : "✕";
                        const why = s.hasAnyReturn ? "con retorno" : s.hasReturnRow ? "la fila llegó sin ningún retorno" : "no hay fila en el snapshot";
                        return (
                          <span key={s.label} title={`${s.bbg ?? "sin ticker"} → ${why}${s.retAsOf ? ` · al ${s.retAsOf}` : ""}`}
                            style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 9, fontWeight: 700, color: col, border: `1px solid ${col}`, borderRadius: 3, padding: "1px 5px", whiteSpace: "nowrap" }}>
                            {s.label}: {txt}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td style={{ ...td, fontSize: 10, ...NUMF, whiteSpace: "nowrap" }}>
                    <div style={{ color: r.ficha ? TEXT1 : NEG }} title={r.ficha ? `Ficha ${r.ficha.ticker}${r.ficha.sharesAB ? " · trae acciones A/B" : ""}` : "Sin ficha cargada"}>
                      F: {r.ficha ? `${r.ficha.ticker.replace(/\s+EQUITY$/i, "")} · ${r.ficha.lastPeriod}` : "—"}
                    </div>
                    <div style={{ color: r.modelTicker ? TEXT1 : TEXT3 }} title={r.modelTicker ? "Modelo del analista que usa la vista" : "Sin modelo"}>
                      M: {r.modelTicker ?? "—"}
                    </div>
                  </td>
                  <td style={{ ...td, fontSize: 10, maxWidth: 360, lineHeight: 1.4 }}>
                    {r.issues.length === 0
                      ? <span style={{ color: POS, fontWeight: 600 }}>Sin observaciones</span>
                      : r.issues.map((it, j) => (
                          <div key={j} style={{ color: ISSUE_COLOR[it.level], fontWeight: it.level === "info" ? 400 : 600, marginBottom: 2 }}>
                            {it.level === "error" ? "✕ " : it.level === "warn" ? "! " : "· "}{it.text}
                          </div>
                        ))}
                  </td>
                  <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>
                    <button onClick={() => toggleHidden(r)} disabled={busy === r.key}
                      title={r.hidden ? "Volver a mostrarla en la tabla" : "Ocultarla de la tabla (no borra datos)"}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 5, border: `1px solid ${BORDER}`, background: "#fff", color: r.hidden ? POS : TEXT2, cursor: busy === r.key ? "default" : "pointer" }}>
                      {r.hidden ? <><Eye size={10} /> Mostrar</> : <><EyeOff size={10} /> Ocultar</>}
                    </button>
                  </td>
                </tr>
              );
            })}
            {!loading && shown.length === 0 && (
              <tr><td colSpan={7} style={{ padding: 26, textAlign: "center", color: TEXT3, fontSize: 12.5 }}>Sin filas para el filtro actual.</td></tr>
            )}
            {loading && !data && (
              <tr><td colSpan={7}style={{ padding: 26, textAlign: "center", color: TEXT3, fontSize: 12.5 }}>Cargando…</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* El otro lado del hueco: retornos cargados que ninguna fila de la vista consume. */}
      {!!data?.unusedReturns.length && (
        <div style={{ marginTop: 8, border: `1px solid ${BORDER}`, borderRadius: 6, overflow: "hidden" }}>
          <button onClick={() => setShowUnused((v) => !v)}
            style={{ display: "flex", alignItems: "center", gap: 7, width: "100%", padding: "7px 10px", background: SURFACE, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, color: TEXT2, textAlign: "left" }}>
            {showUnused ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {data.unusedReturns.length} tickers del snapshot que la vista no usa
            <span style={{ fontWeight: 400, color: TEXT3 }}>· de {data.snapshotRows} filas cargadas</span>
          </button>
          {showUnused && (
            <div style={{ padding: "8px 10px", fontSize: 10.5, color: TEXT2, ...NUMF, lineHeight: 1.7, maxHeight: 140, overflow: "auto" }}>
              {data.unusedReturns.join(" · ")}
              <div style={{ marginTop: 6, fontSize: 10, color: TEXT3, fontFamily: "inherit" }}>
                Son índices, monedas y commodities que carga el script, más empresas que no están en el orden.
                Si alguna debería verse, el ticker de su fila en Homologación no coincide con el que manda el script.
              </div>
            </div>
          )}
        </div>
      )}

      <div style={{ fontSize: 10.5, color: TEXT3, marginTop: 8, lineHeight: 1.55 }}>
        <strong style={{ color: TEXT2 }}>Ocultar</strong> no borra nada: marca la compañía en <em>stock_selection_hidden</em> y la vista la saltea. Se revierte con Mostrar.
        {" "}<strong style={{ color: TEXT2 }}>Sumar compañía</strong> agrega al orden (sección “Otros”) una empresa que ya existe en <em>empresas_industrias_v2</em>; desde Orden y secciones se reubica.
        {" "}Las empresas se crean en <strong style={{ color: TEXT2 }}>Database Tables</strong>; una compañía <em>Sin homologar</em> aparece apenas su nombre exista ahí.
        {" "}Para cambiar el ticker de una fila que ya existe, andá a la pestaña Homologación.
      </div>

      {adding && (
        <SumarCompania
          rows={data?.rows ?? []}
          periodo={periodo}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); load(); onSourceChanged(); }}
        />
      )}
    </div>
  );
}

// ── Sumar una compañía a la vista ───────────────────────────────────────────────
// Sólo trabaja con empresas que YA existen en empresas_industrias_v2: crearlas se hace en
// Database Tables. Sumarla = agregarla a stock_selection_orden (sección "Otros"), que es lo
// que define el universo; con eso ya aparece, y sus fundamentales llegan con la ficha.
//
// Los "datos iniciales" opcionales van a stock_selection_override del trimestre activo: se
// aplican encima de la ficha, son reversibles y quedan en la bitácora.
function SumarCompania({ rows, periodo, onClose, onSaved }: {
  rows: SsRowStatus[]; periodo: PeriodoActivo | null; onClose: () => void; onSaved: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<EmpresaAdminRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [empresa, setEmpresa] = useState<EmpresaAdminRow | null>(null);
  // Datos iniciales: sólo los que el usuario escriba se guardan. Vacío = lo trae la ficha.
  const [vals, setVals] = useState<Record<string, string>>({});
  const [openData, setOpenData] = useState(false);
  const [saving, setSaving] = useState<null | "orden" | "datos">(null);
  const [error, setError] = useState<string | null>(null);

  // Lo que ya está en la vista, por nombre y por ticker: las duales se muestran como una
  // sola compañía pero cada serie tiene su propia fila en la maestra.
  const enVista = useMemo(() => ({
    nombres: new Set(rows.map((r) => r.key)),
    tickers: new Set(rows.flatMap((r) => r.series.map((s) => normBBG(s.bbg))).filter(Boolean)),
  }), [rows]);
  const yaEnVista = (e: EmpresaAdminRow) =>
    enVista.nombres.has(norm(e.nombreLatam)) || enVista.nombres.has(norm(e.nombreChile)) ||
    enVista.tickers.has(normBBG(e.tickerBloomberg));

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults(null); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/admin/empresas?q=${encodeURIComponent(term)}&limit=30`)
        .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Error al buscar"); return d.rows as EmpresaAdminRow[]; })
        .then((found) => { if (!cancelled) setResults(found); })
        .catch((e: Error) => { if (!cancelled) setError(e.message); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const numericos = () => Object.entries(vals)
    .map(([field, raw]) => ({ field, value: Number(String(raw).replace(/\s|,/g, "")) }))
    .filter((c) => String(vals[c.field]).trim() !== "" && Number.isFinite(c.value));

  // nombre_chile primero: es el nombre corto con el que la vista homologa (y el de los
  // overrides). Con otro, la compañía podría salir repetida o sin resolver.
  const nombre = empresa ? (empresa.nombreChile.trim() || empresa.nombreLatam) : "";
  const listo = !!empresa && saving == null;

  const save = async () => {
    if (!listo) return;
    setError(null);
    try {
      setSaving("orden");
      const ro = await fetch("/api/admin/ss-rows", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: nombre }),
      });
      const dor = await ro.json();
      if (!ro.ok) throw new Error(dor.error || "No se pudo sumar al orden");

      // Se guardan contra el trimestre activo de la vista: un override vive por período,
      // igual que cualquier otra edición manual.
      const cells = numericos();
      if (cells.length) {
        if (!periodo) throw new Error("No hay trimestre activo para guardar los datos iniciales.");
        setSaving("datos");
        const r2 = await fetch("/api/chile/stock-selection-v1/overrides", {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fiscalYear: periodo.fy, quarter: periodo.q,
            changes: cells.map((c) => ({ company: nombre, field: c.field, value: c.value })),
          }),
        });
        const d2 = await r2.json();
        if (!r2.ok) throw new Error(d2.error || "Fallaron los datos iniciales");
      }
      onSaved();
    } catch (e) {
      setError((e as Error).message); setSaving(null);
    }
  };

  const grupos = [...new Set(OVERRIDE_FIELDS.filter((o) => o.scope !== "dual").map((o) => o.group))];

  return (
    <div onClick={onClose} className="modal-overlay" style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div onClick={(e) => e.stopPropagation()} className="modal-card" style={{ background: "#fff", borderRadius: 12, width: "min(560px, 96vw)", maxHeight: "92dvh", display: "flex", flexDirection: "column", boxShadow: "0 12px 48px rgba(13,13,56,0.35)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "13px 16px", background: NAVY, color: "#fff" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <Plus size={15} />
            <span style={{ fontSize: 14, fontWeight: 700 }}>Sumar compañía a la vista</span>
          </div>
          <button onClick={onClose} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, border: "1px solid rgba(255,255,255,0.3)", background: "transparent", color: "#fff", cursor: "pointer" }}><X size={15} /></button>
        </div>

        <div style={{ overflow: "auto", flex: 1, padding: "10px 16px 14px" }}>
          <div style={{ fontSize: 11, color: TEXT2, marginBottom: 8, lineHeight: 1.5 }}>
            Elegí una empresa de <em>empresas_industrias_v2</em>. Si no está, primero creala en <strong>Database Tables</strong>.
          </div>

          {/* ── Empresa ─────────────────────────────────────────────────────── */}
          {empresa ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 8, background: "rgba(32,68,220,0.06)", border: "1px solid rgba(32,68,220,0.22)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: TEXT1 }}>{nombre}</div>
                <div style={{ fontSize: 10.5, color: TEXT2, ...NUMF }}>{empresa.tickerBloomberg}</div>
              </div>
              <button onClick={() => setEmpresa(null)} disabled={saving != null}
                style={{ padding: "4px 9px", fontSize: 11, fontWeight: 700, borderRadius: 6, border: `1px solid ${BORDER}`, background: "#fff", color: TEXT2, cursor: "pointer" }}>
                Cambiar
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 9px", borderRadius: 6, background: SURFACE, border: `1px solid ${BORDER}` }}>
                <Search size={12} color={TEXT3} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, ticker o ISIN…" autoFocus
                  style={{ border: "none", outline: "none", fontSize: 12, color: TEXT1, background: "transparent", width: "100%" }} />
              </div>
              {results && (
                <div style={{ marginTop: 6, maxHeight: 220, overflow: "auto", border: `1px solid ${BORDER}`, borderRadius: 6 }}>
                  {results.map((e) => {
                    const dentro = yaEnVista(e);
                    return (
                      <button key={e.id} onClick={() => setEmpresa(e)} disabled={dentro}
                        style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "6px 9px", background: "#fff", border: "none", borderBottom: `1px solid ${BORDER}`, textAlign: "left", cursor: dentro ? "default" : "pointer", opacity: dentro ? 0.55 : 1 }}>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: TEXT1 }}>{e.nombreChile.trim() || e.nombreLatam}</span>
                        <span style={{ fontSize: 10.5, color: TEXT2, whiteSpace: "nowrap", ...NUMF }}>{e.tickerBloomberg}</span>
                        {dentro && <span style={{ fontSize: 9.5, fontWeight: 700, color: TEXT3, whiteSpace: "nowrap" }}>Ya en la vista</span>}
                      </button>
                    );
                  })}
                  {results.length === 0 && !searching && (
                    <div style={{ padding: "12px 10px", fontSize: 11.5, color: TEXT2, lineHeight: 1.5 }}>
                      No está en la maestra. Creala en <strong>Database Tables</strong> y volvé.
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {empresa && (
            <>
              <div style={{ fontSize: 11, color: TEXT2, margin: "10px 0 0", lineHeight: 1.5 }}>
                Queda en el orden, sección <strong>“Otros”</strong>, y aparece en la tabla desde ya. Sus fundamentales
                y sus acciones llegan con la <strong>ficha</strong>. Si querés algún
                número antes, cargalo abajo como dato inicial.
              </div>

              {/* ── Datos iniciales ────────────────────────────────────────────── */}
              <div style={{ marginTop: 10, border: `1px solid ${BORDER}`, borderRadius: 8, overflow: "hidden" }}>
                <button onClick={() => setOpenData((v) => !v)}
                  style={{ display: "flex", alignItems: "center", gap: 7, width: "100%", padding: "8px 10px", background: SURFACE, border: "none", cursor: "pointer", textAlign: "left" }}>
                  {openData ? <ChevronDown size={12} color={TEXT2} /> : <ChevronRight size={12} color={TEXT2} />}
                  <span style={{ fontSize: 12, fontWeight: 700, color: TEXT1 }}>Datos iniciales</span>
                  <span style={{ fontSize: 10.5, color: TEXT3 }}>
                    {periodo ? periodo.label : "sin trimestre activo"}
                  </span>
                  {numericos().length > 0 && (
                    <span style={{ marginLeft: "auto", fontSize: 9.5, fontWeight: 700, color: INK, background: "rgba(32,68,220,0.10)", borderRadius: 4, padding: "1px 6px" }}>
                      {numericos().length} cargados
                    </span>
                  )}
                </button>
                {openData && (
                  <div style={{ padding: "9px 10px 11px" }}>
                    <div style={{ fontSize: 10.5, color: TEXT2, lineHeight: 1.5, marginBottom: 8 }}>
                      Todo en <strong>millones</strong> y en la moneda de reporte, igual que la fuente.
                      Lo que dejes <strong>vacío</strong> lo llena la ficha cuando se cargue.
                      Lo que escribas se guarda como edición manual del trimestre {periodo?.label ?? "activo"} y
                      <strong> sigue ganando sobre el dato cargado</strong> hasta que lo borres desde el panel de edición de la tabla.
                    </div>
                    {!periodo && (
                      <div style={{ fontSize: 10.5, color: WARN, marginBottom: 8 }}>
                        No hay trimestre activo (la tabla todavía no cargó): abrí Stock Selection y volvé.
                      </div>
                    )}
                    {grupos.map((g) => (
                      <div key={g} style={{ marginBottom: 7 }}>
                        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: TEXT3, marginBottom: 3 }}>{g}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: "4px 10px" }}>
                          {OVERRIDE_FIELDS.filter((o) => o.group === g && o.scope !== "dual").map((o) => (
                            <div key={o.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ flex: 1, fontSize: 11, color: TEXT2 }}>{o.label}</span>
                              <input value={vals[o.key] ?? ""} inputMode="decimal"
                                onChange={(e) => setVals((p) => ({ ...p, [o.key]: e.target.value }))}
                                placeholder="—" disabled={!periodo}
                                style={{ width: 86, padding: "4px 7px", fontSize: 11, ...NUMF, textAlign: "right", borderRadius: 5, border: `1px solid ${BORDER}`, background: periodo ? "#fff" : SURFACE, color: TEXT1, outline: "none" }} />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, padding: "10px 16px", borderTop: `1px solid ${BORDER}`, background: SURFACE }}>
          {error && <span style={{ fontSize: 11.5, color: NEG, fontWeight: 600, marginRight: "auto", maxWidth: 300, lineHeight: 1.4 }}>{error}</span>}
          <button onClick={onClose} style={{ padding: "7px 14px", borderRadius: 6, fontSize: 12.5, fontWeight: 600, border: `1px solid ${BORDER}`, background: "#fff", color: TEXT2, cursor: "pointer" }}>Cancelar</button>
          <button onClick={save} disabled={!listo}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 16px", borderRadius: 6, fontSize: 12.5, fontWeight: 600, border: "none", cursor: listo ? "pointer" : "default", color: "#fff", background: listo ? INK : "rgba(13,13,56,0.45)" }}>
            <Save size={13} />
            {saving === "orden" ? "Sumando al orden…" : saving === "datos" ? "Guardando datos…" : "Sumar a la vista"}
          </button>
        </div>
      </div>
    </div>
  );
}
