"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import type { CompanyListItem } from "@/app/api/companies/list/route";
import { useIsSignedIn } from "@/lib/useIsAdmin";
import { FONT_PRIMARY, FONT_SECONDARY, PATRIA } from "@/lib/patriaTheme";

// Buscador de Company Profiles disponible en todas las vistas: la lupa vive en el navbar y
// abre la empresa elegida en /companies?ticker=…. Busca en la misma lista que el panel de
// Company Info: primero las que tienen datos, después el resto de la maestra.

const MAX_RESULTS = 40;

// Sin tildes ni mayúsculas: "cencosud", "Câmara" y "camara" tienen que encontrar lo mismo.
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** 0 = empieza con lo buscado (ticker o nombre); 1 = lo contiene; null = no calza. */
function rank(c: CompanyListItem, q: string): number | null {
  const ticker = norm(c.ticker), nombre = norm(c.nombre ?? "");
  if (ticker.startsWith(q) || nombre.startsWith(q)) return 0;
  return ticker.includes(q) || nombre.includes(q) ? 1 : null;
}

export default function CompanySearchButton() {
  const signedIn = useIsSignedIn();
  const [open, setOpen] = useState(false);
  if (!signedIn) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Buscar compañía"
        title="Buscar compañía (Company Profiles)"
        className="flex items-center justify-center flex-shrink-0 ml-auto min-[1280px]:ml-0 w-12 h-12 min-[1280px]:w-[34px] min-[1280px]:h-[34px]"
        style={{
          borderRadius: 10, cursor: "pointer", touchAction: "manipulation",
          background: "rgba(32,68,220,0.08)", border: "1px solid rgba(32,68,220,0.22)", color: PATRIA.kingBlue,
        }}
      >
        <Search size={17} strokeWidth={2.4} />
      </button>
      {/* Portal: el navbar usa backdrop-filter, que atraparía un position: fixed adentro suyo. */}
      {open && createPortal(<SearchDialog onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [items,  setItems]  = useState<CompanyListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query,  setQuery]  = useState("");
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Se pide al abrir y no con cada página: la lista sólo hace falta si se busca algo.
  useEffect(() => {
    let alive = true;
    fetch("/api/companies/list")
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: { companies?: CompanyListItem[]; universe?: CompanyListItem[] }) => {
        if (alive) setItems([...(d.companies ?? []), ...(d.universe ?? [])]);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const results = useMemo(() => {
    const q = norm(query.trim());
    if (!items) return [];
    if (!q) return items.filter((c) => c.hasData).slice(0, MAX_RESULTS);
    return items
      .map((c) => ({ c, r: rank(c, q) }))
      .filter((x): x is { c: CompanyListItem; r: number } => x.r !== null)
      .sort((a, b) => Number(b.c.hasData) - Number(a.c.hasData) || a.r - b.r)   // sort es estable
      .slice(0, MAX_RESULTS)
      .map((x) => x.c);
  }, [items, query]);

  // La fila marcada con las flechas siempre a la vista.
  useEffect(() => {
    listRef.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  function go(c: CompanyListItem) {
    router.push(`/companies?ticker=${encodeURIComponent(c.ticker)}`);
    onClose();
  }

  function onInputKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor((i) => Math.min(i + 1, results.length - 1)); }
    if (e.key === "ArrowUp")   { e.preventDefault(); setCursor((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter" && results[cursor]) { e.preventDefault(); go(results[cursor]); }
  }

  const message = failed ? "No se pudo cargar la lista de compañías."
    : items && results.length === 0 ? "Ninguna compañía coincide con la búsqueda."
    : null;

  return (
    <div
      onClick={onClose}
      className="modal-overlay"
      style={{
        position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.45)", backdropFilter: "blur(3px)",
        display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "80px 24px 24px",
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Buscar compañía"
        onClick={(e) => e.stopPropagation()}
        className="modal-card"
        style={{
          width: "100%", maxWidth: 520, maxHeight: "70dvh", display: "flex", flexDirection: "column", overflow: "hidden",
          background: PATRIA.white, borderRadius: 14, boxShadow: "0 32px 80px rgba(13,13,56,0.28)",
        }}
      >
        <div style={{ padding: "14px 16px 12px", borderBottom: "1px solid rgba(13,13,56,0.08)", background: "#F5F7FD", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ fontFamily: FONT_PRIMARY, fontSize: 13, fontWeight: 700, color: PATRIA.darkBlue }}>Company Profiles</span>
            <button type="button" onClick={onClose} aria-label="Cerrar"
              style={{ display: "flex", padding: 4, background: "none", border: "none", cursor: "pointer", color: "rgba(13,13,56,0.62)" }}>
              <X size={16} />
            </button>
          </div>
          <div style={{ position: "relative" }}>
            <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "rgba(13,13,56,0.45)" }} />
            <input
              autoFocus
              value={query}
              onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
              onKeyDown={onInputKey}
              placeholder="Nombre o ticker…"
              aria-label="Nombre o ticker de la compañía"
              autoComplete="off"
              style={{
                width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 32px", borderRadius: 8, outline: "none",
                background: PATRIA.white, border: "1px solid rgba(32,68,220,0.35)", color: PATRIA.darkBlue, fontSize: 14, fontFamily: FONT_SECONDARY,
              }}
            />
          </div>
        </div>

        {!items && !failed && (
          <div style={{ display: "flex", justifyContent: "center", padding: 28, color: PATRIA.kingBlue }}>
            <Loader2 size={18} className="animate-spin" />
          </div>
        )}
        {message && <div style={{ padding: "26px 16px", textAlign: "center", fontSize: 12.5, color: "rgba(13,13,56,0.62)" }}>{message}</div>}

        <div ref={listRef} style={{ overflowY: "auto", minHeight: 0 }}>
          {results.map((c, i) => (
            <button
              key={c.ticker}
              type="button"
              onClick={() => go(c)}
              onMouseMove={() => { if (i !== cursor) setCursor(i); }}
              style={{
                display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 16px", textAlign: "left", cursor: "pointer",
                border: "none", borderBottom: "1px solid rgba(13,13,56,0.05)", fontFamily: FONT_SECONDARY,
                background: i === cursor ? "rgba(32,68,220,0.08)" : "transparent",
              }}
            >
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 700, color: PATRIA.darkBlue }}>
                {c.nombre}
              </span>
              {!c.hasData && (
                <span style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, textTransform: "uppercase", color: PATRIA.orange, background: "rgba(255,107,6,0.10)", borderRadius: 4, padding: "1px 5px" }}>
                  No data
                </span>
              )}
              <span style={{ flexShrink: 0, fontSize: 11, color: "rgba(13,13,56,0.55)", fontVariantNumeric: "tabular-nums" }}>{c.ticker}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
