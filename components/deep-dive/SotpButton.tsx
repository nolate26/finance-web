"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { Layers, Plus, X, Upload, Trash2, ExternalLink, FileText, ImageIcon } from "lucide-react";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, TEXT, BORDER } from "@/lib/patriaTheme";
import { tickerPath } from "@/lib/issuer";
import { authorOf, fmtDay } from "@/lib/modelFreshness";
import type { SotpItem } from "@/app/api/companies/[ticker]/sotp/route";

// Botón "SOTP" de la barra del modelo (compañías y bancos). Abre una vista rápida del
// ejercicio del analista (suma de partes, sensibilidad, lo que sea) subido como imagen o
// PDF, presentado como un mensaje: autor, fecha, comentario y la imagen debajo.
// Subir: cualquier usuario logueado (archivo, arrastrar o pegar con Ctrl+V una captura).
// Borrar: quien lo subió o un admin.

const ACCEPT = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
const MAX_MB = 15;

const chip: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, height: 30, boxSizing: "border-box",
  padding: "0 11px", borderRadius: 6, fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap", cursor: "pointer",
};

export default function SotpButton({ kind, ticker }: { kind: "company" | "bank"; ticker: string }) {
  const { data: session, status } = useSession();
  const signedIn = status === "authenticated";
  const [items, setItems] = useState<SotpItem[] | null>(null);
  const [open, setOpen] = useState(false);

  const url = `/api/companies/${tickerPath(ticker)}/sotp`;
  const load = useCallback(() => {
    fetch(`${url}?kind=${kind}`)
      .then((r) => r.json())
      .then((d: { items?: SotpItem[] }) => setItems(d.items ?? []))
      .catch(() => setItems([]));
  }, [url, kind]);
  useEffect(() => { setItems(null); load(); }, [load]);

  const latest = items?.[0] ?? null;

  return (
    <>
      {latest ? (
        <button type="button" onClick={() => setOpen(true)} title={`SOTP subido el ${fmtDay(latest.createdAt)}${latest.note ? ` · ${latest.note}` : ""}`}
          style={{ ...chip, background: "rgba(32,68,220,0.08)", color: PATRIA.kingBlue, border: "1px solid rgba(32,68,220,0.30)" }}>
          <Layers size={13} />
          <span style={{ fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{fmtDay(latest.createdAt)}</span>
          {items!.length > 1 && <span style={{ fontWeight: 600, opacity: 0.7 }}>· {items!.length}</span>}
        </button>
      ) : signedIn ? (
        <button type="button" onClick={() => setOpen(true)} title="Subir el SOTP o un ejercicio del analista (imagen o PDF)"
          style={{ ...chip, background: PATRIA.white, color: TEXT.label, border: "1px dashed rgba(13,13,56,0.28)" }}>
          <Plus size={13} /> Subir SOTP
        </button>
      ) : (
        <span style={{ ...chip, cursor: "default", background: "rgba(13,13,56,0.04)", color: TEXT.muted, border: `1px solid ${BORDER.base}` }}>
          {items === null ? "Checking…" : "Sin SOTP"}
        </span>
      )}

      {open && (
        <SotpModal
          kind={kind} ticker={ticker} url={url} items={items ?? []}
          canUpload={signedIn} me={session?.user?.email ?? null} isAdmin={session?.user?.role === "admin"}
          onChanged={load} onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function SotpModal({ kind, ticker, url, items, canUpload, me, isAdmin, onChanged, onClose }: {
  kind: "company" | "bank"; ticker: string; url: string; items: SotpItem[];
  canUpload: boolean; me: string | null; isAdmin: boolean;
  onChanged: () => void; onClose: () => void;
}) {
  const [selId, setSelId] = useState<number | null>(items[0]?.id ?? null);
  const [composing, setComposing] = useState(items.length === 0);
  const sel = items.find((i) => i.id === selId) ?? items[0] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  // Al agregar/borrar, seleccionar el más nuevo.
  useEffect(() => { setSelId(items[0]?.id ?? null); if (items.length === 0) setComposing(true); }, [items]);

  const del = async (it: SotpItem) => {
    if (!confirm("¿Borrar este SOTP?")) return;
    const r = await fetch(`${url}?id=${it.id}`, { method: "DELETE" });
    if (!r.ok) { alert((await r.json().catch(() => ({}))).error ?? "No se pudo borrar"); return; }
    onChanged();
  };

  return createPortal(
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ width: "min(980px, 100%)", maxHeight: "92dvh", display: "flex", flexDirection: "column", background: PATRIA.white, borderRadius: 10, overflow: "hidden", boxShadow: "0 18px 50px rgba(13,13,56,0.35)" }}>
        {/* Título */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "9px 14px", background: PATRIA.darkBlue, color: PATRIA.white }}>
          <span style={{ fontFamily: FONT_PRIMARY, fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            SOTP · {ticker}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {canUpload && !composing && (
              <button type="button" onClick={() => setComposing(true)} style={hdrBtn}><Plus size={12} /> Nuevo</button>
            )}
            <button type="button" onClick={onClose} title="Cerrar (Esc)" style={{ ...hdrBtn, padding: "3px 6px" }}><X size={14} /></button>
          </div>
        </div>

        <div style={{ overflow: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          {composing && canUpload && (
            <Composer kind={kind} ticker={ticker} url={url}
              onCancel={items.length ? () => setComposing(false) : undefined}
              onDone={() => { setComposing(false); onChanged(); }} />
          )}

          {sel && <Message item={sel} canDelete={isAdmin || (!!me && sel.uploadedBy === me)} onDelete={() => void del(sel)} />}

          {!sel && !canUpload && (
            <div style={{ padding: 30, textAlign: "center", color: TEXT.muted, fontSize: 12.5 }}>No hay SOTP subido para esta compañía.</div>
          )}

          {/* Historial */}
          {items.length > 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: TEXT.muted }}>Historial</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {items.map((it) => {
                  const active = it.id === sel?.id;
                  return (
                    <button key={it.id} type="button" onClick={() => setSelId(it.id)} title={it.note ?? it.fileName ?? ""}
                      style={{
                        display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px", borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: "pointer",
                        background: active ? PATRIA.kingBlue : PATRIA.white, color: active ? PATRIA.white : PATRIA.darkBlue,
                        border: `1px solid ${active ? PATRIA.kingBlue : BORDER.base}`, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums",
                      }}>
                      {it.mimeType === "application/pdf" ? <FileText size={11} /> : <ImageIcon size={11} />}
                      {fmtDay(it.createdAt)}
                      {authorOf(it.uploadedBy) && <span style={{ fontWeight: 500, opacity: 0.75 }}>· {authorOf(it.uploadedBy)}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** El SOTP como un mensaje: autor + fecha, comentario y el archivo debajo. */
function Message({ item, canDelete, onDelete }: { item: SotpItem; canDelete: boolean; onDelete: () => void }) {
  const author = authorOf(item.uploadedBy) || "Analista";
  const isPdf = item.mimeType === "application/pdf";
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <span style={{ width: 30, height: 30, borderRadius: "50%", background: PATRIA.kingBlue, color: PATRIA.white, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 12, flexShrink: 0 }}>
        {author.charAt(0).toUpperCase()}
      </span>
      <div style={{ flex: 1, minWidth: 0, border: `1px solid ${BORDER.base}`, borderRadius: "2px 10px 10px 10px", background: "#F5F7FD", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "7px 10px 4px" }}>
          <span style={{ fontSize: 12, color: PATRIA.darkBlue }}>
            <b>{author}</b>
            <span style={{ color: TEXT.muted, marginLeft: 6, fontSize: 11 }}>{fmtDay(item.createdAt)}</span>
          </span>
          <span style={{ display: "inline-flex", gap: 4 }}>
            <a href={item.fileUrl} target="_blank" rel="noopener noreferrer" title="Abrir en pestaña nueva" style={msgBtn}><ExternalLink size={12} /></a>
            {canDelete && <button type="button" onClick={onDelete} title="Borrar" style={{ ...msgBtn, color: PATRIA.pink }}><Trash2 size={12} /></button>}
          </span>
        </div>
        {item.note && <div style={{ padding: "0 10px 8px", fontSize: 12.5, color: PATRIA.darkBlue, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>{item.note}</div>}
        <div style={{ background: PATRIA.white, borderTop: `1px solid ${BORDER.base}` }}>
          {isPdf ? (
            <iframe src={item.fileUrl} title={item.fileName ?? "SOTP"} style={{ width: "100%", height: "68dvh", border: 0, display: "block" }} />
          ) : (
            <a href={item.fileUrl} target="_blank" rel="noopener noreferrer" title="Ver en tamaño completo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.fileUrl} alt={item.fileName ?? "SOTP"} style={{ display: "block", maxWidth: "100%", margin: "0 auto", cursor: "zoom-in" }} />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function Composer({ kind, ticker, url, onCancel, onDone }: {
  kind: "company" | "bank"; ticker: string; url: string; onCancel?: () => void; onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = useCallback((f: File | null | undefined) => {
    setErr(null);
    if (!f) return;
    if (!ACCEPT.includes(f.type)) { setErr("Sólo imagen (PNG, JPG, WEBP) o PDF"); return; }
    if (f.size > MAX_MB * 1024 * 1024) { setErr(`Máximo ${MAX_MB} MB`); return; }
    setFile(f);
  }, []);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) { setPreview(null); return; }
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // Pegar una captura (Ctrl+V) en cualquier parte del modal.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => ACCEPT.includes(x.type));
      if (f) { e.preventDefault(); pick(new File([f], f.name || `sotp_${Date.now()}.png`, { type: f.type })); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [pick]);

  const submit = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      const up = await fetch("/api/upload", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name.replace(/\.[^.]+$/, ""), contentType: file.type, folder: `sotp/${kind}/${ticker.replace(/[^a-z0-9]/gi, "_")}` }),
      });
      const u = await up.json();
      if (!up.ok) throw new Error(u.error ?? "No se pudo preparar la subida");
      const put = await fetch(u.presignedUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
      if (!put.ok) throw new Error(`Falló la subida a R2 (HTTP ${put.status})`);
      const r = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, fileUrl: u.fileUrl, fileKey: u.key, mimeType: file.type, fileName: file.name, note }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo guardar");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ border: `1px solid ${BORDER.base}`, borderRadius: 8, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
        style={{
          border: `1.5px dashed ${drag ? PATRIA.kingBlue : "rgba(13,13,56,0.25)"}`, borderRadius: 8, padding: preview ? 6 : "22px 12px",
          background: drag ? "rgba(32,68,220,0.05)" : "#FAFBFE", textAlign: "center", cursor: "pointer", color: TEXT.label, fontSize: 12,
        }}>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="preview" style={{ maxWidth: "100%", maxHeight: 260, display: "block", margin: "0 auto" }} />
        ) : file ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: PATRIA.darkBlue, fontWeight: 700 }}><FileText size={14} /> {file.name}</span>
        ) : (
          <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
            <Upload size={18} style={{ color: PATRIA.kingBlue }} />
            <b style={{ color: PATRIA.darkBlue }}>Arrastra, elige un archivo o pega una captura (Ctrl+V)</b>
            Imagen (PNG, JPG, WEBP) o PDF · máx. {MAX_MB} MB
          </span>
        )}
        <input ref={inputRef} type="file" accept={ACCEPT.join(",")} style={{ display: "none" }} onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} disabled={busy}
        placeholder="Comentario (opcional): SOTP post venta Perú, sensibilidad a cobre…"
        style={{ resize: "vertical", padding: "6px 8px", fontSize: 12.5, borderRadius: 5, border: `1px solid ${BORDER.base}`, fontFamily: "inherit", color: PATRIA.darkBlue }} />
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
        {err && <span style={{ marginRight: "auto", fontSize: 11.5, color: PATRIA.pink, fontWeight: 600 }}>{err}</span>}
        {onCancel && <button type="button" onClick={onCancel} disabled={busy} style={{ ...actBtn, background: PATRIA.white, color: TEXT.label, border: `1px solid ${BORDER.base}` }}>Cancelar</button>}
        <button type="button" onClick={() => void submit()} disabled={!file || busy}
          style={{ ...actBtn, background: PATRIA.kingBlue, color: PATRIA.white, border: "none", opacity: !file || busy ? 0.5 : 1, cursor: !file || busy ? "default" : "pointer" }}>
          {busy ? "Subiendo…" : "Publicar"}
        </button>
      </div>
    </div>
  );
}

const hdrBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 4, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.3)",
  color: PATRIA.white, borderRadius: 5, padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
};
const msgBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, borderRadius: 4,
  border: `1px solid ${BORDER.base}`, background: PATRIA.white, color: TEXT.label, cursor: "pointer",
};
const actBtn: React.CSSProperties = { padding: "6px 14px", borderRadius: 5, fontSize: 12, fontWeight: 700, cursor: "pointer" };
