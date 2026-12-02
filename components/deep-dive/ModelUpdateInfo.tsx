"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Check, X, AlertTriangle } from "lucide-react";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { tickerPath } from "@/lib/issuer";
import { useIsSignedIn } from "@/lib/useIsAdmin";
import type { ModelNotesPayload, ModelFichaRef } from "@/app/api/companies/[ticker]/model-notes/route";

// Fila "Model updated" de la tabla de info del deep-dive (ModelExplorer y BankModelExplorer):
//   · la fecha de la versión, destacada si tiene más de 3 meses;
//   · el contexto automático cruzando con Presentations → Fichas PDF: "post 3Q26" si la
//     ficha de ese trimestre se subió antes que el modelo, o un aviso si hay una ficha más
//     nueva que el modelo todavía no incorpora;
//   · un comentario libre sobre la actualización ("post TSX", "cambio de guidance"…) que
//     cualquier usuario logueado escribe en línea (model_update_notes).

const STALE_DAYS = 92; // ~3 meses
const DAY = 86_400_000;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmtDay = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MESES[m - 1]} ${String(y).slice(2)}`;
};
const ageText = (days: number) =>
  days < 1 ? "hoy" : days < 45 ? `hace ${days} día${days === 1 ? "" : "s"}` : `hace ${Math.round(days / 30.4)} meses`;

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

  const days = Math.floor((Date.now() - new Date(`${updateDate}T00:00:00Z`).getTime()) / DAY);
  const stale = days > STALE_DAYS;
  const ctx = data ? fichaContext(data.fichas, updateDate) : null;

  const chip: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 8px", borderRadius: 4,
    fontSize: 11, fontWeight: 700, whiteSpace: "nowrap", fontFamily: FONT_SECONDARY,
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {/* Fecha + antigüedad. >3 meses: naranja, para que no pase inadvertido. */}
        <span
          title={stale ? `Modelo con más de 3 meses sin actualizar (${days} días)` : `${days} días desde la actualización`}
          style={{
            ...chip,
            fontVariantNumeric: "tabular-nums",
            background: stale ? "rgba(255,107,6,0.14)" : "#F5F7FD",
            color: stale ? "#C25205" : PATRIA.darkBlue,
            border: `1px solid ${stale ? PATRIA.orange : "rgba(13,13,56,0.12)"}`,
          }}>
          {stale && <AlertTriangle size={11} />}
          {fmtDay(updateDate)}
          <span style={{ fontWeight: 500, opacity: 0.8 }}>· {ageText(days)}</span>
        </span>

        {/* Contexto automático contra Fichas PDF */}
        {ctx?.before && (
          <span title={`Ficha ${ctx.before.quarterLabel} subida el ${fmtDay(ctx.before.uploadedAt)} (${ctx.before.title}): el modelo es posterior`}
            style={{ ...chip, background: "rgba(32,68,220,0.08)", color: PATRIA.kingBlue, border: "1px solid rgba(32,68,220,0.22)" }}>
            post {ctx.before.quarterLabel}{ctx.before.multi ? " (multi)" : ""}
          </span>
        )}
        {ctx?.after && (
          <span title={`La ficha ${ctx.after.quarterLabel} se subió el ${fmtDay(ctx.after.uploadedAt)}, después de esta versión del modelo: puede no incorporar esos resultados`}
            style={{ ...chip, background: "rgba(248,72,94,0.08)", color: PATRIA.pink, border: "1px solid rgba(248,72,94,0.28)" }}>
            pre {ctx.after.quarterLabel} · ficha {fmtDay(ctx.after.uploadedAt)}
          </span>
        )}
        {data && !ctx?.before && !ctx?.after && (
          <span style={{ fontSize: 10.5, color: TEXT.muted }} title="No hay Ficha PDF de esta compañía en Presentations">sin ficha PDF</span>
        )}
      </div>

      {/* Comentario libre sobre la actualización */}
      {editing ? (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <input ref={inputRef} value={draft} maxLength={300} disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(false); }}
            placeholder="Ej: post 3Q26, post TSX, nuevo guidance…"
            style={{ flex: 1, minWidth: 160, maxWidth: 340, padding: "3px 8px", fontSize: 11.5, borderRadius: 4, border: `1px solid ${PATRIA.kingBlue}`, outline: "none", color: PATRIA.darkBlue }} />
          <button type="button" onClick={() => void save()} disabled={saving} title="Guardar (Enter). Vacío lo borra."
            style={iconBtn(PATRIA.kingBlue, true)}><Check size={12} /></button>
          <button type="button" onClick={() => setEditing(false)} disabled={saving} title="Cancelar (Esc)"
            style={iconBtn(TEXT.label, false)}><X size={12} /></button>
          {err && <span style={{ fontSize: 10.5, color: PATRIA.pink, fontWeight: 600 }}>{err}</span>}
        </div>
      ) : note ? (
        <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: PATRIA.darkBlue }}>
          <span style={{ fontStyle: "italic" }}>“{note.note}”</span>
          <span style={{ fontSize: 10, color: TEXT.muted }} title={note.updatedAt}>
            {note.updatedBy ? `— ${note.updatedBy.split("@")[0]}` : ""}
          </span>
          {canEdit && (
            <button type="button" onClick={() => { setDraft(note.note); setEditing(true); }} title="Editar comentario"
              style={{ ...iconBtn(TEXT.label, false), width: 20, height: 20 }}><Pencil size={10} /></button>
          )}
        </div>
      ) : canEdit ? (
        <button type="button" onClick={() => { setDraft(""); setEditing(true); }}
          title="Agregar un comentario sobre esta actualización (lo ve todo el equipo)"
          style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 7px", fontSize: 10.5, fontWeight: 600, borderRadius: 4, border: "1px dashed rgba(13,13,56,0.25)", background: "transparent", color: TEXT.label, cursor: "pointer" }}>
          <Plus size={10} /> comentario
        </button>
      ) : null}
    </div>
  );
}

const iconBtn = (color: string, solid: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, borderRadius: 4,
  border: solid ? "none" : "1px solid rgba(13,13,56,0.14)", background: solid ? color : "#fff", color: solid ? "#fff" : color, cursor: "pointer",
});
