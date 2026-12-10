"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Check, X, Clock, MessageSquareText } from "lucide-react";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { tickerPath } from "@/lib/issuer";
import { useIsSignedIn } from "@/lib/useIsAdmin";
import { STALE_DAYS, STALE_STYLE, ageDays, ageText, authorOf, fmtDay } from "@/lib/modelFreshness";
import type { ModelNotesPayload, ModelFichaRef } from "@/app/api/companies/[ticker]/model-notes/route";

// Fila "Model updated" de la tabla de info del deep-dive (ModelExplorer y BankModelExplorer).
// Dos líneas:
//   1. Estado: fecha de la versión + antigüedad (naranja si pasa de 3 meses) y el contexto
//      automático contra Presentations → Fichas PDF ("post 3Q26" si la ficha se subió antes
//      que el modelo; "pre 3Q26" si hay una ficha más nueva que el modelo no incorpora).
//   2. Contexto del analista: comentario libre de la actualización ("post venta Perú",
//      "pre 3Q26", "nuevo guidance"…), que escribe cualquier usuario logueado
//      (model_update_notes). Es el mismo que aparece en la tabla de Analyst Estimates.

/** Contexto contra las Fichas PDF: la ficha anterior al modelo y, si hay, la posterior. */
function fichaContext(fichas: ModelFichaRef[], updateDate: string) {
  // Fin del día de la versión: una ficha subida ese mismo día cuenta como "antes".
  const cut = new Date(`${updateDate}T23:59:59.999Z`).getTime();
  const own = fichas.filter((f) => !f.multi);
  const pool = own.length ? own : fichas; // sin ficha propia, la multi que la incluye
  const before = pool.find((f) => new Date(f.uploadedAt).getTime() <= cut) ?? null;
  const after = [...pool].reverse().find((f) => new Date(f.uploadedAt).getTime() > cut) ?? null;
  return { before, after };
}

const chip: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 4,
  fontSize: 11, fontWeight: 700, whiteSpace: "nowrap", fontFamily: FONT_SECONDARY, lineHeight: 1.5,
};

export default function ModelUpdateInfo({ kind, ticker, updateDate }: {
  kind: "company" | "bank";
  ticker: string;
  updateDate: string; // "YYYY-MM-DD" de la versión mostrada
}) {
  const canEdit = useIsSignedIn();
  const [data, setData] = useState<ModelNotesPayload | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const url = `/api/companies/${tickerPath(ticker)}/model-notes`;
  useEffect(() => {
    let cancelled = false;
    setData(null);
    fetch(`${url}?kind=${kind}`)
      .then((r) => r.json())
      .then((d: ModelNotesPayload & { error?: string }) => { if (!cancelled && !d.error) setData(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [url, kind]);

  // Al cambiar de versión se cierra la edición en curso.
  useEffect(() => { setEditing(false); setErr(null); }, [updateDate]);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const note = data?.notes[updateDate] ?? null;

  const save = useCallback(async () => {
    setSaving(true); setErr(null);
    try {
      const r = await fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, updateDate, note: draft }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo guardar");
      setData((d) => {
        if (!d) return d;
        const notes = { ...d.notes };
        if (j.note) notes[updateDate] = j.note; else delete notes[updateDate];
        return { ...d, notes };
      });
      setEditing(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [url, kind, updateDate, draft]);

  const days  = ageDays(updateDate);
  const stale = days > STALE_DAYS;
  const ctx   = data ? fichaContext(data.fichas, updateDate) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {/* ── 1. Estado: fecha + antigüedad + contexto de fichas ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span
          title={stale ? `Más de 3 meses sin actualizar (${days} días)` : `${days} días desde la actualización`}
          style={{
            ...chip, fontVariantNumeric: "tabular-nums",
            background: stale ? STALE_STYLE.bg : "#F5F7FD",
            color:      stale ? STALE_STYLE.text : PATRIA.darkBlue,
            border: `1px solid ${stale ? STALE_STYLE.border : "rgba(13,13,56,0.12)"}`,
          }}>
          {stale && <Clock size={11} />}
          {fmtDay(updateDate)}
          <span style={{ fontWeight: 500, opacity: 0.8 }}>· {ageText(days)}</span>
          {stale && <span style={{ fontWeight: 800, letterSpacing: "0.03em" }}>· desactualizado</span>}
        </span>

        {ctx?.before && (
          <span title={`Ficha ${ctx.before.quarterLabel} subida el ${fmtDay(ctx.before.uploadedAt)} (${ctx.before.title}): el modelo es posterior`}
            style={{ ...chip, background: "rgba(32,68,220,0.07)", color: PATRIA.kingBlue, border: "1px solid rgba(32,68,220,0.22)" }}>
            post {ctx.before.quarterLabel}{ctx.before.multi ? " (multi)" : ""}
          </span>
        )}
        {ctx?.after && (
          <span title={`La ficha ${ctx.after.quarterLabel} se subió el ${fmtDay(ctx.after.uploadedAt)}, después de esta versión del modelo: puede no incorporar esos resultados`}
            style={{ ...chip, background: "rgba(248,72,94,0.07)", color: PATRIA.pink, border: "1px solid rgba(248,72,94,0.28)" }}>
            pre {ctx.after.quarterLabel} · ficha {fmtDay(ctx.after.uploadedAt)}
          </span>
        )}
        {data && !ctx?.before && !ctx?.after && (
          <span style={{ fontSize: 10.5, color: TEXT.muted }} title="No hay Ficha PDF de esta compañía en Presentations">sin ficha PDF</span>
        )}
      </div>

      {/* ── 2. Contexto del analista ── */}
      {editing ? (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <input ref={inputRef} value={draft} maxLength={300} disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(false); }}
            placeholder="Contexto de la actualización: pre 3Q26, post venta Perú, nuevo guidance…"
            style={{ flex: 1, minWidth: 200, maxWidth: 420, padding: "4px 8px", fontSize: 11.5, borderRadius: 4, border: `1px solid ${PATRIA.kingBlue}`, outline: "none", color: PATRIA.darkBlue }} />
          <button type="button" onClick={() => void save()} disabled={saving} title="Guardar (Enter). Vacío lo borra."
            style={iconBtn(PATRIA.kingBlue, true)}><Check size={12} /></button>
          <button type="button" onClick={() => setEditing(false)} disabled={saving} title="Cancelar (Esc)"
            style={iconBtn(TEXT.label, false)}><X size={12} /></button>
          {err && <span style={{ fontSize: 10.5, color: PATRIA.pink, fontWeight: 600 }}>{err}</span>}
        </div>
      ) : note ? (
        <div style={{
          display: "flex", alignItems: "flex-start", gap: 7, maxWidth: 460,
          padding: "5px 8px 5px 9px", borderRadius: 4,
          background: "rgba(32,68,220,0.05)", borderLeft: `2px solid ${PATRIA.kingBlue}`,
        }}>
          <MessageSquareText size={12} style={{ color: PATRIA.kingBlue, flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11.5, color: PATRIA.darkBlue, lineHeight: 1.4 }}>{note.note}</div>
            <div style={{ fontSize: 10, color: TEXT.muted, marginTop: 1 }}>
              Contexto de la actualización{authorOf(note.updatedBy) ? ` · ${authorOf(note.updatedBy)}` : ""} · {fmtDay(note.updatedAt)}
            </div>
          </div>
          {canEdit && (
            <button type="button" onClick={() => { setDraft(note.note); setEditing(true); }} title="Editar comentario"
              style={{ ...iconBtn(TEXT.label, false), width: 20, height: 20, flexShrink: 0 }}><Pencil size={10} /></button>
          )}
        </div>
      ) : canEdit ? (
        <button type="button" onClick={() => { setDraft(""); setEditing(true); }}
          title="Agregar el contexto de esta actualización (lo ve todo el equipo, también en Analyst Estimates)"
          style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", fontSize: 10.5, fontWeight: 600, borderRadius: 4, border: "1px dashed rgba(13,13,56,0.25)", background: "transparent", color: TEXT.label, cursor: "pointer" }}>
          <Plus size={10} /> Agregar contexto
        </button>
      ) : null}
    </div>
  );
}

const iconBtn = (color: string, solid: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, borderRadius: 4,
  border: solid ? "none" : "1px solid rgba(13,13,56,0.14)", background: solid ? color : "#fff", color: solid ? "#fff" : color, cursor: "pointer",
});
