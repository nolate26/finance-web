"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { FileText, Download, Upload, Trash2, Search, ShieldAlert, Pencil, MessageSquareText, X, CalendarDays, ArrowDownAZ } from "lucide-react";
import CreatePresentationModal from "@/components/CreatePresentationModal";
import ReviewCaseModal from "@/components/presentations/ReviewCaseModal";
import { REVIEWABLE_CATEGORY, SECTOR_CATEGORY, type Presentation } from "@/lib/presentationDto";
import { recommendationColors, formatTargetPrice } from "@/lib/recommendations";
import type { FichaRow as Ficha } from "@/app/api/fichas/route";
import { useIsAdmin, useIsSignedIn } from "@/lib/useIsAdmin";
import { countryName } from "@/lib/countryNames";
import { periodKey } from "@/lib/quarters";

// Clave de orden del período de una ficha (quarter o mes, mayor = más nuevo).
const fichaKey = (f: { fiscal_year: number; quarter: number; month: number | null }) =>
  periodKey(f.fiscal_year, f.quarter, f.month);

// ── Orden de las listas ───────────────────────────────────────────────────────
// Por defecto, fecha (más nuevo primero); el botón "Name" pasa a alfabético.
type SortMode = "date" | "name";
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

// Fecha de un documento: la del caso si la tiene; si no, la de carga (la misma que se muestra).
const presDate = (p: Presentation) => p.case_date ?? p.created_at;
function comparePres(a: Presentation, b: Presentation, sort: SortMode): number {
  return sort === "name"
    ? byText(a.title, b.title) || presDate(b).localeCompare(presDate(a))
    : presDate(b).localeCompare(presDate(a)) || byText(a.title, b.title);
}

// Fichas: la "fecha" es el período del informe (quarter/mes) y, dentro de él, la de carga.
const fichaName = (f: Ficha) => (f.multi ? f.title : f.company_name);
function compareFichas(a: Ficha, b: Ficha, sort: SortMode): number {
  const byDate = fichaKey(b) - fichaKey(a) || b.created_at.localeCompare(a.created_at);
  return sort === "name" ? byText(fichaName(a), fichaName(b)) || byDate : byDate || byText(fichaName(a), fichaName(b));
}

// ── Constants ─────────────────────────────────────────────────────────────────

type MainCategory = "fichas" | "sectorial_updates" | "economics_team" | "sell_side" | "investment_cases" | "client_presentations";

// Cada grupo es una barra aparte: el research junto, y casos y clientes cada uno por su lado.
const MAIN_TAB_GROUPS: { key: MainCategory; label: string }[][] = [
  [
    { key: "fichas",            label: "Fichas"            },
    { key: "sectorial_updates", label: "Sectorial Updates" },
    { key: "economics_team",    label: "Economics Team"    },
    { key: "sell_side",       label: "Sell Side"         },
  ],
  [{ key: "investment_cases",     label: "Investment Cases"     }],
  [{ key: "client_presentations", label: "Client Presentations" }],
];

// Fund options for "client_presentations" sub-filter
const CLIENT_FUND_FILTERS = [
  { value: "Pionero/MRV",                              label: "Pionero / MRV",                              group: "Chile" },
  { value: "Orange",                                   label: "Orange",                                     group: "Chile" },
  { value: "LA Equities (LX) / LA Small Cap (LX)",     label: "LA Equities (LX) / LA Small Cap (LX)",       group: "LatAm" },
  { value: "Glory",                                    label: "Glory",                                      group: "LatAm" },
  { value: "Mercer",                                   label: "Mercer",                                     group: "LatAm" },
] as const;

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

// Países de una ficha: el suyo, o el de cada empresa si es multi.
// Valor del chip "Multi-company" en la fila de países (no choca con un código de 2 letras).
const MULTI_FILTER = "__multi__";

function fichaCountrySet(f: Ficha): Set<string> {
  return f.multi ? new Set(f.tickers.map((t) => t.country)) : new Set([f.country]);
}

// Funds per region (values must match what's stored in DB as `region` for client_presentations)
const CP_CHILE_FUNDS = CLIENT_FUND_FILTERS.filter((f) => f.group === "Chile");
const CP_LATAM_FUNDS = CLIENT_FUND_FILTERS.filter((f) => f.group === "LatAm");

// ── Shared bits ───────────────────────────────────────────────────────────────

const PILL_WRAP: React.CSSProperties = { background: "rgba(13,13,56,0.04)", border: "1px solid rgba(13,13,56,0.08)", width: "fit-content" };

function pillStyle(active: boolean): React.CSSProperties {
  return {
    background: active ? "#fff" : "transparent",
    color:      active ? "#001EAF" : "rgba(13,13,56,0.62)",
    boxShadow:  active ? "0 1px 3px rgba(13,13,56,0.10)" : "none",
    whiteSpace: "nowrap",
  };
}

function PdfIcon() {
  return (
    <div
      className="flex-shrink-0 flex items-center justify-center w-9 h-9 rounded-lg"
      style={{ background: "rgba(248,72,94,0.08)", border: "1px solid rgba(248,72,94,0.15)" }}
    >
      <FileText size={16} style={{ color: "#F8485E" }} />
    </div>
  );
}

function PdfLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all"
      style={{ background: "rgba(32,68,220,0.08)", color: "#2044DC", border: "1px solid rgba(32,68,220,0.20)", textDecoration: "none" }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.14)")}
      onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.08)")}
    >
      <Download size={11} /> PDF
    </a>
  );
}

// ── Presentation row ──────────────────────────────────────────────────────────

// Una empresa del caso: ticker + TP + rating, en el color de la recomendación.
function TickerChip({ t }: { t: Presentation["tickers"][number] }) {
  const c = recommendationColors(t.recommendation);
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[10px] font-secondary tabular-nums px-2 py-0.5 rounded-md"
      style={{ background: c.bg, color: c.text, border: `1px solid ${c.border}`, whiteSpace: "nowrap" }}
      title={`${t.company_name}${t.target_price != null ? ` · TP ${formatTargetPrice(t.target_price)}` : ""}`}
    >
      <strong style={{ fontWeight: 800 }}>{t.ticker.replace(/ EQUITY$/i, "")}</strong>
      {t.recommendation && <span style={{ fontWeight: 800, opacity: 0.85 }}>{t.recommendation}</span>}
      {t.target_price != null && <span style={{ opacity: 0.75 }}>TP {formatTargetPrice(t.target_price)}</span>}
    </span>
  );
}

function FileRow({
  pres, isAdmin, deleting, onReview, onDelete, onOpenComment,
}: {
  pres: Presentation; isAdmin: boolean; deleting: boolean;
  onReview: (p: Presentation) => void; onDelete: (p: Presentation) => void;
  onOpenComment: (p: Presentation) => void;
}) {
  const pending = pres.review_status === "pending";
  // En sectorial updates y economics la descripción es texto largo: se lee en su panel, como en fichas.
  const commentLabel = presCommentLabel(pres);
  return (
    <div
      className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-4 border-b border-patria-dark-blue/[0.06] last:border-0 transition-colors"
      style={{ ...(pending ? { background: "rgba(255,107,6,0.035)" } : {}), opacity: deleting ? 0.45 : 1 }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.02)")}
      onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = pending ? "rgba(255,107,6,0.035)" : "transparent")}
    >
      <PdfIcon />

      {/* Title + description + empresas cubiertas. En teléfono ocupa el resto de la
          primera línea y los badges / acciones de la fila bajan a la segunda. */}
      <div className="flex-1 min-w-0 basis-[calc(100%-3.25rem)] sm:basis-auto">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-sm font-semibold truncate" style={{ color: "#0D0D38" }}>{pres.title}</p>
          {pending && (
            <span
              className="flex-shrink-0 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
              style={{ background: "rgba(255,107,6,0.12)", color: "#C25205", border: "1px solid rgba(255,107,6,0.30)", whiteSpace: "nowrap" }}
            >
              Pending review
            </span>
          )}
        </div>
        {pres.description && !commentLabel && (
          <p className="text-xs mt-0.5 leading-relaxed" style={{ color: "rgba(13,13,56,0.62)" }}>{pres.description}</p>
        )}
        {pres.tickers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {pres.tickers.map((t) => <TickerChip key={t.ticker} t={t} />)}
          </div>
        )}
      </div>

      {/* Origin badge */}
      <span
        className="flex-shrink-0 text-xs font-semibold px-2 py-0.5 rounded-md"
        style={
          pres.is_sell_side
            ? { background: "rgba(255,107,6,0.08)", color: "#FF6B06", border: "1px solid rgba(255,107,6,0.20)", whiteSpace: "nowrap" }
            : { background: "rgba(32,68,220,0.07)", color: "#2044DC",  border: "1px solid rgba(32,68,220,0.18)", whiteSpace: "nowrap" }
        }
      >
        {pres.is_sell_side ? "Sell Side" : "Moneda"}
      </span>

      {/* Fecha del caso si la tiene; si no, la de carga */}
      <span className="font-secondary tabular-nums text-xs flex-shrink-0 sm:min-w-[90px] sm:text-right" style={{ color: "rgba(13,13,56,0.28)" }}>
        {formatDate(pres.case_date ?? pres.created_at)}
      </span>

      {/* Revisar / editar — sólo admin, sólo casos */}
      {isAdmin && pres.category === REVIEWABLE_CATEGORY && (
        <button
          type="button"
          onClick={() => onReview(pres)}
          title={pending ? "Review this case" : "Edit this case"}
          className="flex-shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-all"
          style={
            pending
              ? { background: "rgba(255,107,6,0.10)", color: "#C25205", border: "1px solid rgba(255,107,6,0.30)", cursor: "pointer" }
              : { background: "#fff", color: "rgba(13,13,56,0.62)", border: "1px solid rgba(13,13,56,0.16)", cursor: "pointer" }
          }
        >
          {pending ? <><ShieldAlert size={11} /> Review</> : <><Pencil size={11} /> Edit</>}
        </button>
      )}

      {commentLabel && pres.description?.trim() && <CommentButton label={commentLabel} onClick={() => onOpenComment(pres)} />}
      <PdfLink href={pres.file_url} />

      {/* Eliminar — sólo admin, igual que en fichas */}
      {isAdmin && (
        <button
          type="button"
          title="Delete this document"
          disabled={deleting}
          onClick={() => onDelete(pres)}
          className="flex-shrink-0 inline-flex items-center justify-center rounded-md transition-all"
          style={{ width: 30, height: 30, background: "transparent", border: "1px solid rgba(248,72,94,0.18)", color: "#F8485E", cursor: deleting ? "not-allowed" : "pointer" }}
          onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(248,72,94,0.08)")}
          onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

// ── Comentarios ───────────────────────────────────────────────────────────────
// El "Quarter report" de la ficha y el comentario de un sectorial update se leen en un
// panel propio: son texto largo y no entran en la fila.

interface CommentDoc {
  badge:     string;
  tag?:      string;   // quarter de la ficha
  tickers:   string;
  heading:   string;
  subtitle?: string;
  text:      string;
  createdAt: string;
  fileUrl:   string;
}

const fichaComment = (f: Ficha): CommentDoc => ({
  badge: "Earnings comment", tag: f.quarter_label, tickers: f.ticker, heading: f.company_name,
  subtitle: f.title, text: f.description ?? "", createdAt: f.created_at, fileUrl: f.file_url,
});

// Categorías cuya descripción va en panel propio (null = se muestra en línea).
function presCommentLabel(p: Presentation): string | null {
  if (p.category === SECTOR_CATEGORY) return "Sector comment";
  if (p.category === "economics_team") return "Economics comment";
  return null;
}

const presComment = (p: Presentation): CommentDoc => ({
  badge: presCommentLabel(p) ?? "Comment", tickers: p.tickers.map((t) => t.ticker.replace(/ EQUITY$/i, "")).join(" · "),
  heading: p.title, text: p.description ?? "", createdAt: p.created_at, fileUrl: p.file_url,
});

function CommentButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all"
      style={{ background: "rgba(255,107,6,0.08)", color: "#C25205", border: "1px solid rgba(255,107,6,0.28)", cursor: "pointer", whiteSpace: "nowrap" }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(255,107,6,0.14)")}
      onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(255,107,6,0.08)")}
    >
      <MessageSquareText size={11} /> {label}
    </button>
  );
}

function CommentModal({ doc, onClose }: { doc: CommentDoc; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      className="modal-overlay"
      style={{
        position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.55)",
        backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: "32px 24px",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-card"
        style={{
          background: "#fff", borderRadius: 16, width: "100%", maxWidth: 760, maxHeight: "88dvh",
          display: "flex", flexDirection: "column", overflow: "hidden",
          boxShadow: "0 32px 80px rgba(13,13,56,0.28), 0 0 0 1px rgba(13,13,56,0.06)",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "18px 22px 14px", borderBottom: "1px solid rgba(13,13,56,0.07)", background: "linear-gradient(to bottom, #F5F7FD, #fff)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="flex items-center gap-2 flex-wrap" style={{ marginBottom: 6 }}>
              <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "0.10em", textTransform: "uppercase", color: "#C25205", background: "rgba(255,107,6,0.10)", border: "1px solid rgba(255,107,6,0.28)", borderRadius: 6, padding: "2px 8px" }}>
                {doc.badge}
              </span>
              {doc.tag && (
                <span className="font-secondary tabular-nums" style={{ fontSize: 11, fontWeight: 700, color: "#0D0D38", background: "rgba(13,13,56,0.06)", border: "1px solid rgba(13,13,56,0.14)", borderRadius: 6, padding: "2px 8px" }}>
                  {doc.tag}
                </span>
              )}
              <span className="font-secondary tabular-nums" style={{ fontSize: 11, color: "rgba(13,13,56,0.45)" }}>{doc.tickers}</span>
            </div>
            <div style={{ fontSize: 17, fontWeight: 800, color: "#0D0D38", lineHeight: 1.3 }}>{doc.heading}</div>
            {doc.subtitle && <div style={{ fontSize: 12, color: "rgba(13,13,56,0.62)", marginTop: 3 }}>{doc.subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: 8, flexShrink: 0, background: "transparent", border: "1px solid rgba(13,13,56,0.10)", color: "rgba(13,13,56,0.62)", cursor: "pointer" }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Texto — se respetan los saltos de línea tal como se escribieron */}
        <div style={{ flex: 1, overflowY: "auto", padding: "20px 26px 26px" }}>
          <p className="font-secondary" style={{ fontSize: 13.5, lineHeight: 1.75, color: "#0D0D38", whiteSpace: "pre-wrap", margin: 0 }}>
            {doc.text}
          </p>
        </div>

        {/* Pie: atajo al PDF del mismo documento */}
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, padding: "12px 22px", borderTop: "1px solid rgba(13,13,56,0.07)", background: "#F5F7FD" }}>
          <span className="font-secondary tabular-nums" style={{ fontSize: 11, color: "rgba(13,13,56,0.45)", marginRight: "auto" }}>
            Uploaded {formatDate(doc.createdAt)}
          </span>
          <PdfLink href={doc.fileUrl} />
        </div>
      </div>
    </div>
  );
}

// ── Ficha row ─────────────────────────────────────────────────────────────────

function FichaRowView({
  ficha, isAdmin, deleting, onDelete, onOpenComment,
}: {
  ficha: Ficha; isAdmin: boolean; deleting: boolean; onDelete: (f: Ficha) => void;
  onOpenComment: (f: Ficha) => void;
}) {
  const hasComment = !!ficha.description?.trim();
  return (
    <div
      className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-4 border-b border-patria-dark-blue/[0.06] last:border-0 transition-colors"
      style={{ opacity: deleting ? 0.45 : 1 }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(32,68,220,0.02)")}
      onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
    >
      <PdfIcon />

      {/* Company + title (en teléfono, primera línea completa; ver FileRow) */}
      <div className="flex-1 min-w-0 basis-[calc(100%-3.25rem)] sm:basis-auto">
        <p className="text-sm font-semibold truncate" style={{ color: "#0D0D38" }}>{ficha.multi ? ficha.title : ficha.company_name}</p>
        {/* El quarter report ya no va en línea: es texto largo y tiene su propio botón */}
        {ficha.multi ? (
          // Multi: una ficha, varias empresas — cada una en su chip.
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {ficha.tickers.map((t) => (
              <span
                key={t.ticker}
                className="text-[10px] font-secondary tabular-nums px-2 py-0.5 rounded-md"
                style={{ background: "rgba(13,13,56,0.05)", color: "#0D0D38", border: "1px solid rgba(13,13,56,0.12)", whiteSpace: "nowrap" }}
                title={t.company_name}
              >
                <strong style={{ fontWeight: 800 }}>{t.ticker.replace(/ EQUITY$/i, "")}</strong>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs mt-0.5 truncate" style={{ color: "rgba(13,13,56,0.62)" }}>
            {ficha.title}
          </p>
        )}
      </div>

      {/* Ticker BBG — en las multi ya están en los chips */}
      {!ficha.multi && (
        <span className="flex-shrink-0 text-xs font-secondary tabular-nums" style={{ color: "rgba(13,13,56,0.45)", whiteSpace: "nowrap" }}>
          {ficha.ticker}
        </span>
      )}

      {/* Quarter del informe — el dato que ordena las fichas */}
      <span
        className="flex-shrink-0 text-xs font-bold font-secondary tabular-nums px-2 py-0.5 rounded-md"
        style={{ background: "rgba(13,13,56,0.06)", color: "#0D0D38", border: "1px solid rgba(13,13,56,0.14)", whiteSpace: "nowrap", letterSpacing: "0.02em" }}
      >
        {ficha.quarter_label}
      </span>

      {/* Country badge */}
      <span
        className="flex-shrink-0 text-xs font-semibold px-2 py-0.5 rounded-md"
        style={{ background: "rgba(32,68,220,0.07)", color: "#2044DC", border: "1px solid rgba(32,68,220,0.18)", whiteSpace: "nowrap" }}
      >
        {[...fichaCountrySet(ficha)].map(countryName).join(" · ")}
      </span>

      {/* Date */}
      <span className="font-secondary tabular-nums text-xs flex-shrink-0 sm:min-w-[90px] sm:text-right" style={{ color: "rgba(13,13,56,0.28)" }}>
        {formatDate(ficha.created_at)}
      </span>

      {hasComment && <CommentButton label="Earnings comment" onClick={() => onOpenComment(ficha)} />}
      <PdfLink href={ficha.file_url} />

      {/* Delete (admin) */}
      {isAdmin && (
        <button
          type="button"
          title="Delete ficha"
          disabled={deleting}
          onClick={() => onDelete(ficha)}
          className="flex-shrink-0 inline-flex items-center justify-center rounded-md transition-all"
          style={{ width: 30, height: 30, background: "transparent", border: "1px solid rgba(248,72,94,0.18)", color: "#F8485E", cursor: deleting ? "not-allowed" : "pointer" }}
          onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(248,72,94,0.08)")}
          onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function PresentationsPage() {
  const [presentations, setPresentations] = useState<Presentation[]>([]);
  const [fichas,        setFichas]        = useState<Ficha[]>([]);
  const [loading,       setLoading]       = useState(true);
  const [showModal,     setShowModal]     = useState(false);
  // Subir es de todo el equipo; borrar, sólo admin.
  const isAdmin   = useIsAdmin();
  const canUpload = useIsSignedIn();

  const [mainCategory, setMainCategory] = useState<MainCategory>("fichas");
  // For sectorial_updates / sell_side / investment_cases
  const [subFilter,   setSubFilter]    = useState<string>("chile");
  // For client_presentations — two-level: region → fund
  const [cpRegion,     setCpRegion]     = useState<"chile" | "latam">("chile");
  const [cpFund,       setCpFund]       = useState<string>("All");
  // For fichas — country (code) + quarter + free text over company / ticker / title
  const [fichaCountry, setFichaCountry] = useState<string>("All");
  const [fichaQuarter, setFichaQuarter] = useState<string>("All");
  const [fichaSearch,  setFichaSearch]  = useState("");
  // Orden de la lista; se mantiene al cambiar de pestaña.
  const [sortBy,       setSortBy]       = useState<SortMode>("date");
  const [deletingId,  setDeletingId]   = useState<string | null>(null);
  const [deleteError,  setDeleteError]  = useState<string | null>(null);
  const [fichasError,        setFichasError]        = useState<string | null>(null);
  const [presentationsError, setPresentationsError] = useState<string | null>(null);
  // Caso abierto en el panel de revisión del admin.
  const [reviewing,    setReviewing]    = useState<Presentation | null>(null);
  // Comentario abierto en el panel de lectura.
  const [comment,      setComment]      = useState<CommentDoc | null>(null);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  // Un endpoint caído NO debe verse como "no hay documentos": son dos cosas distintas
  // y confundirlas manda a buscar el problema al lado equivocado.
  const fetchAll = useCallback(async () => {
    type Loaded<T> = { ok: true; data: T } | { ok: false; error: string };

    async function load<T>(
      url: string,
      pick: (d: Record<string, unknown>) => T,
      fallbackMsg: string,
    ): Promise<Loaded<T>> {
      try {
        const res = await fetch(url);
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((d as { error?: string }).error ?? `HTTP ${res.status}`);
        return { ok: true, data: pick(d as Record<string, unknown>) };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : fallbackMsg };
      }
    }

    const [pres, fic] = await Promise.all([
      load("/api/presentations", (d) => (d.presentations as Presentation[]) ?? [], "Failed to load presentations"),
      load("/api/fichas",        (d) => (d.fichas as Ficha[]) ?? [],               "Failed to load fichas"),
    ]);

    if (pres.ok) { setPresentations(pres.data); setPresentationsError(null); }
    else         { setPresentations([]);        setPresentationsError(pres.error); }

    if (fic.ok)  { setFichas(fic.data); setFichasError(null); }
    else         { setFichas([]);       setFichasError(fic.error); }

    setLoading(false);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // ── Tab switch ────────────────────────────────────────────────────────────
  function handleMainCategory(cat: MainCategory) {
    setMainCategory(cat);
    setSubFilter("chile");   // for sectorial_updates / sell_side / investment_cases
    setCpRegion("chile");    // for client_presentations
    setCpFund("All");
    setFichaCountry("All");
    setFichaQuarter("All");
    setFichaSearch("");
    setDeleteError(null);
  }

  function handleCpRegion(r: "chile" | "latam") {
    setCpRegion(r);
    setCpFund("All");   // reset fund when switching region
  }

  // ── After save ────────────────────────────────────────────────────────────
  function handleSaved(pres: Presentation) {
    setPresentations((prev) => [pres, ...prev]);
    setShowModal(false);
    const cat = pres.category as MainCategory;
    setMainCategory(cat);
    if (cat === "client_presentations") {
      const isChile = CP_CHILE_FUNDS.some((f) => f.value === pres.region);
      setCpRegion(isChile ? "chile" : "latam");
      setCpFund(pres.region);
    } else {
      setSubFilter(pres.region);
    }
  }

  // Revisión: el caso vuelve actualizado (editado y/o aprobado) y se reemplaza en sitio.
  function handleReviewed(p: Presentation) {
    setPresentations((prev) => prev.map((x) => (x.id === p.id ? p : x)));
    setReviewing(null);
  }

  // ── Borrar una presentación (admin) ───────────────────────────────────────
  async function handleDeletePresentation(p: Presentation) {
    const what = p.tickers.length
      ? `"${p.title}" (${p.tickers.map((t) => t.ticker.replace(/ EQUITY$/i, "")).join(", ")})`
      : `"${p.title}"`;
    if (!window.confirm(`Delete ${what}? The file will be removed from storage.`)) return;

    setDeletingId(p.id);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/presentations/${encodeURIComponent(p.id)}`, { method: "DELETE" });
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(error ?? `HTTP ${res.status}`);
      }
      setPresentations((prev) => prev.filter((x) => x.id !== p.id));
      setReviewing((r) => (r?.id === p.id ? null : r));   // si estaba abierto en revisión, se cierra
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete document");
    } finally {
      setDeletingId(null);
    }
  }

  function handleFichaSaved(f: Ficha) {
    // Una ficha viva por ticker: la nueva reemplaza a la anterior de esa empresa,
    // igual que hizo el servidor. Las multi reemplazan a la multi del mismo título.
    const sameTitle = (x: Ficha) => x.title.trim().toLowerCase() === f.title.trim().toLowerCase();
    setFichas((prev) => f.multi
      ? [f, ...prev.filter((x) => !x.multi || !sameTitle(x))]
      : [f, ...prev.filter((x) => x.multi || x.ticker.toUpperCase() !== f.ticker.toUpperCase())]);
    setShowModal(false);
    setMainCategory("fichas");
    setFichaCountry(f.multi ? MULTI_FILTER : f.country);
    setFichaQuarter("All");
    setFichaSearch("");
  }

  // ── Delete ficha (admin) ──────────────────────────────────────────────────
  async function handleDeleteFicha(f: Ficha) {
    if (!window.confirm(`Delete the ${f.quarter_label} ficha of ${f.company_name} (${f.ticker})? The PDF will be removed from storage.`)) return;
    setDeletingId(f.id);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/fichas/${encodeURIComponent(f.id)}`, { method: "DELETE" });
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(error ?? `HTTP ${res.status}`);
      }
      setFichas((prev) => prev.filter((x) => x.id !== f.id));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete ficha");
    } finally {
      setDeletingId(null);
    }
  }

  // ── Filtered lists ────────────────────────────────────────────────────────
  const activeCpFundValues: string[] = (cpRegion === "chile" ? CP_CHILE_FUNDS : CP_LATAM_FUNDS).map((f) => f.value);

  const displayFiles = presentations.filter((p) => {
    if (p.category !== mainCategory) return false;
    if (mainCategory === "client_presentations") {
      if (!activeCpFundValues.includes(p.region)) return false;
      if (cpFund !== "All" && p.region !== cpFund) return false;
    } else if (mainCategory !== "economics_team") {   // economics no tiene región
      if (p.region !== subFilter) return false;
    }
    return true;
  });
  displayFiles.sort((a, b) => comparePres(a, b, sortBy));

  // Países presentes en las fichas individuales, con conteo, ordenados por nombre
  // visible. Las multi no entran acá: tienen su propio chip "Multi-company".
  const fichaCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of fichas) {
      if (!f.multi) counts.set(f.country, (counts.get(f.country) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([code, n]) => ({ code, label: countryName(code), n }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [fichas]);
  const multiCount = useMemo(() => fichas.filter((f) => f.multi).length, [fichas]);

  // Quarters presentes, del más nuevo al más viejo, con su conteo.
  const fichaQuarters = useMemo(() => {
    const counts = new Map<string, { label: string; key: number; n: number }>();
    for (const f of fichas) {
      const prev = counts.get(f.quarter_label);
      if (prev) prev.n++;
      else counts.set(f.quarter_label, { label: f.quarter_label, key: fichaKey(f), n: 1 });
    }
    return [...counts.values()].sort((a, b) => b.key - a.key);
  }, [fichas]);

  const displayFichas = useMemo(() => {
    const q = fichaSearch.trim().toLowerCase();
    return fichas.filter((f) => {
      // Un país muestra sólo sus individuales; MULTI_FILTER, sólo las multi.
      if (fichaCountry === MULTI_FILTER ? !f.multi : fichaCountry !== "All" && (f.multi || f.country !== fichaCountry)) return false;
      if (fichaQuarter !== "All" && f.quarter_label !== fichaQuarter) return false;
      if (q && !(
        f.company_name.toLowerCase().includes(q) ||
        f.ticker.toLowerCase().includes(q) ||
        f.title.toLowerCase().includes(q)
      )) return false;
      return true;
    });
  }, [fichas, fichaCountry, fichaQuarter, fichaSearch]);

  // Las multi-empresa van en su propia lista, debajo de los países.
  const multiFichas = useMemo(
    () => displayFichas.filter((f) => f.multi).sort((a, b) => compareFichas(a, b, sortBy)),
    [displayFichas, sortBy],
  );

  // Agrupadas por país (sólo cuando se ve "All"); dentro del país, por empresa.
  const fichaGroups = useMemo(() => {
    const byCountry = new Map<string, Ficha[]>();
    for (const f of displayFichas) {
      if (f.multi) continue;
      const arr = byCountry.get(f.country) ?? [];
      arr.push(f);
      byCountry.set(f.country, arr);
    }
    return [...byCountry.entries()]
      .map(([code, rows]) => ({
        code,
        label: countryName(code),
        rows: [...rows].sort((a, b) => compareFichas(a, b, sortBy)),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [displayFichas, sortBy]);

  const isFichas = mainCategory === "fichas";
  const docCount = isFichas ? displayFichas.length : displayFiles.length;

  // Cola de revisión: investment cases que nadie verificó todavía. Sólo la ve el admin.
  const pendingCases = useMemo(
    () => presentations.filter((p) => p.review_status === "pending" && p.category === REVIEWABLE_CATEGORY),
    [presentations],
  );

  // ── Loading ───────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center h-[80dvh]">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-full border-2 animate-spin" style={{ borderColor: "rgba(32,68,220,0.15)", borderTopColor: "#2044DC" }} />
          <p className="text-sm font-secondary tabular-nums" style={{ color: "rgba(13,13,56,0.62)" }}>Loading presentations…</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Un solo uploader: abre en la categoría de la pestaña activa, pero el admin
          puede cambiarla adentro (Fichas incluida). */}
      {showModal && canUpload && (
        <CreatePresentationModal
          defaultCategory={mainCategory}
          defaultRegion={subFilter}
          onSave={handleSaved}
          onSaveFicha={handleFichaSaved}
          existingFichas={fichas}
          onClose={() => setShowModal(false)}
        />
      )}

      {comment && <CommentModal doc={comment} onClose={() => setComment(null)} />}

      {/* Panel de revisión de un caso — sólo admin */}
      {reviewing && isAdmin && (
        <ReviewCaseModal
          presentation={reviewing}
          onSaved={handleReviewed}
          onDelete={handleDeletePresentation}
          onClose={() => setReviewing(null)}
        />
      )}

      <div className="max-w-[1200px] mx-auto page-shell">

        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: "#0D0D38", letterSpacing: "-0.035em", lineHeight: 1.15, margin: 0 }}>Presentations</h1>
            <p style={{ fontSize: 12, marginTop: 5, color: "rgba(13,13,56,0.62)", fontWeight: 500, letterSpacing: "0.01em" }}>Company fichas · Sectorial updates · Economics · Research reports · Investor presentations</p>
          </div>
          <div className="flex items-center gap-3">
            {canUpload && (
              <button
                onClick={() => setShowModal(true)}
                style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "7px 15px", borderRadius: 8, background: "#2044DC", border: "none", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
              >
                <Upload size={14} /> Upload
              </button>
            )}
            <span className="text-xs font-secondary tabular-nums px-2 py-1 rounded" style={{ background: "rgba(32,68,220,0.08)", color: "#2044DC" }}>
              {docCount} document{docCount !== 1 ? "s" : ""}
            </span>
          </div>
        </div>

        {/* ── Cola de revisión (admin) ────────────────────────────────────
            Los casos los sube cualquiera del equipo, así que el admin necesita ver
            de una que hay algo esperando verificación. Mismo patrón que el
            UnmappedTickersAlert del deep-dive. */}
        {isAdmin && pendingCases.length > 0 && (
          <div
            className="mb-4 rounded-lg"
            style={{ background: "rgba(255,107,6,0.06)", border: "1px solid rgba(255,107,6,0.28)", padding: "11px 14px" }}
          >
            <div className="flex items-start gap-2.5 flex-wrap">
              <ShieldAlert size={15} style={{ color: "#FF6B06", flexShrink: 0, marginTop: 1 }} />
              <div className="flex-1 min-w-0">
                <p style={{ fontSize: 12.5, fontWeight: 700, color: "#C25205", margin: 0 }}>
                  {pendingCases.length} investment case{pendingCases.length !== 1 ? "s" : ""} pendiente{pendingCases.length !== 1 ? "s" : ""} de revisión
                </p>
                <p style={{ fontSize: 11, color: "rgba(13,13,56,0.62)", margin: "3px 0 0", lineHeight: 1.5 }}>
                  Verificá empresas, target price y recomendación contra el documento, y aprobalos.
                </p>
                <div className="flex flex-wrap gap-2 mt-2.5">
                  {pendingCases.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { setMainCategory(REVIEWABLE_CATEGORY as MainCategory); setSubFilter(p.region); setReviewing(p); }}
                      className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-all"
                      style={{ background: "#fff", color: "#0D0D38", border: "1px solid rgba(255,107,6,0.30)", cursor: "pointer", maxWidth: "min(340px, 100%)" }}
                    >
                      <span className="truncate">{p.title}</span>
                      <span className="font-secondary tabular-nums truncate" style={{ color: "rgba(13,13,56,0.45)", fontWeight: 500, maxWidth: "45%" }}>
                        {p.tickers.map((t) => t.ticker.replace(/ EQUITY$/i, "")).join(", ") || "sin tickers"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Level 1: Category tabs ──────────────────────────────────── */}
        <div className="flex flex-wrap items-center mb-4" style={{ gap: "8px 18px" }}>
          {MAIN_TAB_GROUPS.map((group) => (
            <div key={group[0].key} className="tab-rail flex items-center" style={{ gap: 2, padding: "3px", borderRadius: 10, background: "rgba(13,13,56,0.04)", border: "1px solid rgba(13,13,56,0.08)", width: "fit-content", maxWidth: "100%" }}>
              {group.map(({ key, label }) => {
                const active = mainCategory === key;
                return (
                  <button
                    key={key}
                    onClick={() => handleMainCategory(key)}
                    className="px-5 py-1.5 rounded-lg text-sm transition-all"
                    style={{
                      background: active ? "#FFFFFF"  : "transparent",
                      color:      active ? "#0D0D38"  : "rgba(13,13,56,0.62)",
                      border:     active ? "1px solid rgba(13,13,56,0.11)" : "1px solid transparent",
                      boxShadow:  active ? "0 1px 3px rgba(13,13,56,0.09)" : "none",
                      fontWeight: active ? 700 : 500,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* ── Level 2: Sub-filter ─────────────────────────────────────── */}
        <div className="flex flex-col gap-2 mb-5">

          {/* Client Presentations → Chile/LatAm first, then funds inside */}
          {mainCategory === "client_presentations" && (
            <>
              {/* Row 1: Chile / LatAm region toggle */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
                  {(["chile", "latam"] as const).map((r) => (
                    <button
                      key={r}
                      onClick={() => handleCpRegion(r)}
                      className="px-4 py-1 rounded text-xs font-semibold transition-all"
                      style={pillStyle(cpRegion === r)}
                    >
                      {r === "chile" ? "Chile" : "LatAm"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 2: fund buttons for the selected region */}
              <div className="tab-rail flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
                <button
                  onClick={() => setCpFund("All")}
                  className="px-3 py-1 rounded text-xs font-semibold transition-all"
                  style={pillStyle(cpFund === "All")}
                >
                  All
                </button>
                {(cpRegion === "chile" ? CP_CHILE_FUNDS : CP_LATAM_FUNDS).map((f) => (
                  <button
                    key={f.value}
                    onClick={() => setCpFund(f.value)}
                    className="px-3 py-1 rounded text-xs font-semibold transition-all"
                    style={pillStyle(cpFund === f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Sectorial Updates, Sell Side & Investment Cases → Chile / LatAm */}
          {(mainCategory === "sectorial_updates" || mainCategory === "sell_side" || mainCategory === "investment_cases") && (
            <div className="flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
              {[{ value: "chile", label: "Chile" }, { value: "latam", label: "LatAm" }].map((r) => (
                <button
                  key={r.value}
                  onClick={() => setSubFilter(r.value)}
                  className="px-4 py-1 rounded text-xs font-semibold transition-all"
                  style={pillStyle(subFilter === r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}

          {/* Fichas → country chips + quarter chips + search */}
          {isFichas && (
            <>
              {/* Row 1: país */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "rgba(13,13,56,0.45)", minWidth: 52 }}>Country</span>
                <div className="tab-rail flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
                  <button
                    onClick={() => setFichaCountry("All")}
                    className="px-3 py-1 rounded text-xs font-semibold transition-all"
                    style={pillStyle(fichaCountry === "All")}
                  >
                    All
                  </button>
                  {fichaCountries.map((c) => (
                    <button
                      key={c.code}
                      onClick={() => setFichaCountry(c.code)}
                      className="px-3 py-1 rounded text-xs font-semibold transition-all"
                      style={pillStyle(fichaCountry === c.code)}
                    >
                      {c.label}
                      <span className="font-secondary tabular-nums" style={{ marginLeft: 5, opacity: 0.55, fontWeight: 500 }}>{c.n}</span>
                    </button>
                  ))}
                  {multiCount > 0 && (
                    <button
                      onClick={() => setFichaCountry(MULTI_FILTER)}
                      className="px-3 py-1 rounded text-xs font-semibold transition-all"
                      style={pillStyle(fichaCountry === MULTI_FILTER)}
                    >
                      Multi-company
                      <span className="font-secondary tabular-nums" style={{ marginLeft: 5, opacity: 0.55, fontWeight: 500 }}>{multiCount}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Row 2: quarter del informe + buscador */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "rgba(13,13,56,0.45)", minWidth: 52 }}>Period</span>
                <div className="tab-rail flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
                  <button
                    onClick={() => setFichaQuarter("All")}
                    className="px-3 py-1 rounded text-xs font-semibold transition-all"
                    style={pillStyle(fichaQuarter === "All")}
                  >
                    All
                  </button>
                  {fichaQuarters.map((q) => (
                    <button
                      key={q.label}
                      onClick={() => setFichaQuarter(q.label)}
                      className="px-3 py-1 rounded text-xs font-semibold font-secondary tabular-nums transition-all"
                      style={pillStyle(fichaQuarter === q.label)}
                    >
                      {q.label}
                      <span className="font-secondary tabular-nums" style={{ marginLeft: 5, opacity: 0.55, fontWeight: 500 }}>{q.n}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 px-2.5 rounded-md" style={{ background: "#F5F7FD", border: "1px solid rgba(13,13,56,0.12)", height: 30, minWidth: 220, flex: "1 1 220px", maxWidth: 360 }}>
                  <Search size={13} style={{ color: "rgba(13,13,56,0.40)", flexShrink: 0 }} />
                  <input
                    value={fichaSearch}
                    onChange={(e) => setFichaSearch(e.target.value)}
                    placeholder="Company, ticker or title…"
                    className="font-secondary"
                    style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", fontSize: 12, color: "#0D0D38" }}
                  />
                </div>
              </div>
            </>
          )}

          {/* Orden — para todas las pestañas */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: "rgba(13,13,56,0.45)", minWidth: 52 }}>Sort</span>
            <div className="flex items-center gap-1 p-0.5 rounded-md" style={PILL_WRAP}>
              {([
                { value: "date", label: "Date", Icon: CalendarDays },
                { value: "name", label: "Name", Icon: ArrowDownAZ  },
              ] as const).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSortBy(value)}
                  title={value === "date" ? "Newest first" : "A → Z"}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold transition-all"
                  style={pillStyle(sortBy === value)}
                >
                  <Icon size={12} /> {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {deleteError && (
          <div className="mb-4 px-3 py-2 rounded-md text-xs" style={{ background: "rgba(248,72,94,0.05)", border: "1px solid rgba(248,72,94,0.18)", color: "#F8485E" }}>
            {deleteError}
          </div>
        )}

        {/* ── File list ────────────────────────────────────────────────── */}
        {isFichas ? (
          fichasError ? (
            <div className="card flex flex-col items-center justify-center py-16 gap-3 text-center" style={{ color: "#F8485E" }}>
              <FileText size={34} style={{ opacity: 0.4 }} />
              <p className="text-sm font-semibold">Could not load fichas.</p>
              <p className="text-xs font-secondary" style={{ color: "rgba(13,13,56,0.62)", maxWidth: 460 }}>{fichasError}</p>
            </div>
          ) : displayFichas.length === 0 ? (
            <div className="card flex flex-col items-center justify-center py-20 gap-4" style={{ color: "rgba(13,13,56,0.45)" }}>
              <FileText size={40} style={{ opacity: 0.3 }} />
              <p className="text-sm">{fichas.length === 0 ? "No fichas uploaded yet." : "No fichas match this selection."}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {fichaGroups.map((g) => (
                <div key={g.code}>
                  {/* Section header: sólo aporta cuando hay más de un país en pantalla */}
                  {fichaCountry === "All" && (
                    <div className="flex items-baseline gap-2 mb-2 px-1">
                      <span style={{ fontSize: 11, fontWeight: 700, color: "rgba(13,13,56,0.62)", textTransform: "uppercase", letterSpacing: "0.07em" }}>{g.label}</span>
                      <span className="font-secondary tabular-nums" style={{ fontSize: 11, color: "rgba(13,13,56,0.40)" }}>{g.rows.length}</span>
                    </div>
                  )}
                  <div className="card overflow-hidden" style={{ padding: 0 }}>
                    {g.rows.map((f) => (
                      <FichaRowView
                        key={f.id}
                        ficha={f}
                        isAdmin={isAdmin}
                        deleting={deletingId === f.id}
                        onDelete={handleDeleteFicha}
                        onOpenComment={(f) => setComment(fichaComment(f))}
                      />
                    ))}
                  </div>
                </div>
              ))}

              {/* Fichas de varias empresas: lista aparte, siempre con su encabezado */}
              {multiFichas.length > 0 && (
                <div>
                  <div className="flex items-baseline gap-2 mb-2 px-1">
                    <span style={{ fontSize: 11, fontWeight: 700, color: "rgba(13,13,56,0.62)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Multi-company</span>
                    <span className="font-secondary tabular-nums" style={{ fontSize: 11, color: "rgba(13,13,56,0.40)" }}>{multiFichas.length}</span>
                  </div>
                  <div className="card overflow-hidden" style={{ padding: 0 }}>
                    {multiFichas.map((f) => (
                      <FichaRowView
                        key={f.id}
                        ficha={f}
                        isAdmin={isAdmin}
                        deleting={deletingId === f.id}
                        onDelete={handleDeleteFicha}
                        onOpenComment={(f) => setComment(fichaComment(f))}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        ) : presentationsError ? (
          <div className="card flex flex-col items-center justify-center py-16 gap-3 text-center" style={{ color: "#F8485E" }}>
            <FileText size={34} style={{ opacity: 0.4 }} />
            <p className="text-sm font-semibold">Could not load presentations.</p>
            <p className="text-xs font-secondary" style={{ color: "rgba(13,13,56,0.62)", maxWidth: 460 }}>{presentationsError}</p>
          </div>
        ) : displayFiles.length === 0 ? (
          <div className="card flex flex-col items-center justify-center py-20 gap-4" style={{ color: "rgba(13,13,56,0.45)" }}>
            <FileText size={40} style={{ opacity: 0.3 }} />
            <p className="text-sm">No documents found for this selection.</p>
          </div>
        ) : (
          <div className="card overflow-hidden" style={{ padding: 0 }}>
            {displayFiles.map((pres) => (
              <FileRow
                key={pres.id}
                pres={pres}
                isAdmin={isAdmin}
                deleting={deletingId === pres.id}
                onReview={setReviewing}
                onDelete={handleDeletePresentation}
                onOpenComment={(p) => setComment(presComment(p))}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
