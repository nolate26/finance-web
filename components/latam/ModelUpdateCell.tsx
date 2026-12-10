"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock, MessageSquareText, ArrowUpRight, X } from "lucide-react";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { STALE_DAYS, STALE_STYLE, ageDays, ageText, authorOf, fmtDay } from "@/lib/modelFreshness";

// Celda "Update As Of" de Analyst Estimates.
//   · Modelo con más de 3 meses (misma regla que el deep-dive): se marca fuerte — fecha en
//     una pastilla naranja clara con letra rosada, reloj y "> 3M"; la tabla además tiñe la
//     celda completa (STALE_STYLE.cellBg). Tiene que saltar a la vista que no está al día.
//   · Con contexto del analista (model_update_notes, el comentario de "Model updated" en el
//     deep-dive): un ícono de nota que abre un pop-up con el comentario.

export interface UpdateNote { note: string; updatedBy: string | null; updatedAt: string }

export default function ModelUpdateCell({ ticker, updateDate, note, dateText, onOpenModel, compact = false }: {
  ticker: string;
  updateDate: string;            // "YYYY-MM-DD"
  note: UpdateNote | null;
  dateText: string;              // fecha ya formateada como el resto de la tabla
  onOpenModel: () => void;
  compact?: boolean;             // teléfono: línea secundaria bajo la compañía
}) {
  const days  = ageDays(updateDate);
  const stale = days > STALE_DAYS;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
      {stale ? (
        <span
          title={`Modelo desactualizado: más de 3 meses sin actualizar (${ageText(days)})`}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            padding: compact ? "0 5px" : "1px 6px", borderRadius: 4,
            background: STALE_STYLE.bg, border: `1px solid ${STALE_STYLE.border}`,
            color: STALE_STYLE.text, fontWeight: 800,
          }}>
          <Clock size={compact ? 9 : 11} strokeWidth={2.6} />
          {dateText}
          <span style={{ fontSize: compact ? 8.5 : 9.5, fontWeight: 800, letterSpacing: "0.04em", opacity: 0.9 }}>
            &gt;3M
          </span>
        </span>
      ) : (
        <span title={ageText(days)} style={{ color: compact ? TEXT.muted : TEXT.label }}>
          {dateText}
        </span>
      )}
      {note && (
        <button
          ref={btnRef}
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
          aria-label="Ver el contexto de la actualización"
          aria-expanded={open}
          title={note.note}
          style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            width: compact ? 16 : 18, height: compact ? 16 : 18, padding: 0, borderRadius: 4, cursor: "pointer",
            border: `1px solid ${open ? PATRIA.kingBlue : "rgba(32,68,220,0.28)"}`,
            background: open ? PATRIA.kingBlue : "rgba(32,68,220,0.07)",
            color: open ? PATRIA.white : PATRIA.kingBlue,
          }}>
          <MessageSquareText size={compact ? 9 : 10} strokeWidth={2.2} />
        </button>
      )}
      {open && note && (
        <NotePopover anchor={btnRef} ticker={ticker} updateDate={updateDate} days={days} stale={stale}
          note={note} onClose={() => setOpen(false)} onOpenModel={() => { setOpen(false); onOpenModel(); }} />
      )}
    </span>
  );
}

// Pop-up anclado al ícono. Va en un portal a <body>: la tabla está dentro de un contenedor
// con overflow-x y lo recortaría. Se cierra con clic afuera, Esc, scroll o resize.
function NotePopover({ anchor, ticker, updateDate, days, stale, note, onClose, onOpenModel }: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  ticker: string; updateDate: string; days: number; stale: boolean;
  note: UpdateNote; onClose: () => void; onOpenModel: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const W = 300;

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const h = boxRef.current?.offsetHeight ?? 160;
    const below = r.bottom + 6 + h <= window.innerHeight - 8;
    setPos({
      top:  below ? r.bottom + 6 : Math.max(8, r.top - 6 - h),
      left: Math.min(Math.max(8, r.left - 12), window.innerWidth - W - 8),
    });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!boxRef.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  const author = authorOf(note.updatedBy);

  return createPortal(
    <div
      ref={boxRef}
      role="dialog"
      aria-label={`Contexto de la actualización de ${ticker}`}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: W, zIndex: 1000,
        background: PATRIA.white, borderRadius: 8, overflow: "hidden",
        border: "1px solid rgba(13,13,56,0.14)", boxShadow: "0 8px 28px rgba(13,13,56,0.18)",
        fontFamily: FONT_SECONDARY, visibility: pos ? "visible" : "hidden",
      }}>
      {/* Encabezado: compañía + versión */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px 8px 12px", background: PATRIA.darkBlue, color: PATRIA.white }}>
        <MessageSquareText size={13} style={{ flexShrink: 0, opacity: 0.85 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.72 }}>
            Contexto de la actualización
          </div>
          <div style={{ fontSize: 12.5, fontWeight: 800 }}>{ticker}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar"
          style={{ display: "inline-flex", border: "none", background: "transparent", color: "rgba(255,255,255,0.72)", cursor: "pointer", padding: 2 }}>
          <X size={14} />
        </button>
      </div>

      <div style={{ padding: "10px 12px 4px" }}>
        {/* Versión del modelo y su antigüedad */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: TEXT.label, marginBottom: 8, fontVariantNumeric: "tabular-nums" }}>
          <span>Modelo del <b style={{ color: PATRIA.darkBlue }}>{fmtDay(updateDate)}</b></span>
          <span style={{
            display: "inline-flex", alignItems: "center", gap: 3, padding: "0 6px", borderRadius: 3, fontSize: 10.5, fontWeight: 700,
            color: stale ? STALE_STYLE.text : TEXT.label,
            background: stale ? STALE_STYLE.bg : "#F5F7FD",
            border: `1px solid ${stale ? STALE_STYLE.border : "rgba(13,13,56,0.10)"}`,
          }}>
            {stale && <Clock size={9} strokeWidth={2.4} />}
            {ageText(days)}{stale ? " · desactualizado" : ""}
          </span>
        </div>

        {/* El comentario */}
        <div style={{ fontSize: 12.5, lineHeight: 1.45, color: PATRIA.darkBlue, padding: "6px 0 6px 10px", borderLeft: `2px solid ${PATRIA.kingBlue}`, whiteSpace: "normal", wordBreak: "break-word" }}>
          {note.note}
        </div>
        <div style={{ fontSize: 10, color: TEXT.muted, margin: "5px 0 0" }}>
          {author ? `${author} · ` : ""}{fmtDay(note.updatedAt)}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", padding: "6px 10px 9px" }}>
        <button type="button" onClick={onOpenModel}
          style={{ display: "inline-flex", alignItems: "center", gap: 3, border: "none", background: "transparent", padding: 0, cursor: "pointer", fontSize: 11, fontWeight: 700, color: PATRIA.kingBlue }}>
          Abrir modelo <ArrowUpRight size={12} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
