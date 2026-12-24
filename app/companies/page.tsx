"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { PanelLeft } from "lucide-react";
import CompanySidebar from "@/components/deep-dive/CompanySidebar";
import ValuationChart from "@/components/deep-dive/ValuationChart";
import KPICards from "@/components/deep-dive/KPICards";
import ConsensusChart from "@/components/deep-dive/ConsensusChart";
import PriceEarningsChart from "@/components/deep-dive/PriceEarningsChart";
import AnalystDonut from "@/components/deep-dive/AnalystDonut";
import ConsensusMomentumCards from "@/components/deep-dive/ConsensusMomentumCards";
import RelatedReports from "@/components/deep-dive/RelatedReports";
import ResearchNotesPanel from "@/components/deep-dive/ResearchNotesPanel";
import UnmappedTickersAlert from "@/components/deep-dive/UnmappedTickersAlert";
import ModelExplorer from "@/components/deep-dive/ModelExplorer";
import BankModelExplorer from "@/components/deep-dive/BankModelExplorer";
import type { CompanyListItem } from "@/app/api/companies/list/route";
import type { DeepDivePayload, PortfolioWeightSnap } from "@/app/api/companies/[ticker]/route";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, TEXT_ON_DARK } from "@/lib/patriaTheme";
import { PatriaTitle } from "@/components/patria/PatriaTitle";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { useCompact } from "@/lib/useBreakpoint";
import { tickerPath } from "@/lib/issuer";

// ── Shared card style ─────────────────────────────────────────────────────────
const CARD: React.CSSProperties = {
  background: "#fff",
  border: "1px solid rgba(13,13,56,0.08)",
  borderRadius: 12,
  padding: "18px 20px",
  boxShadow: "0 1px 4px rgba(13,13,56,0.06)",
};

// ── Section label ─────────────────────────────────────────────────────────────
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <PatriaTitle style={{ marginBottom: 14, borderRadius: 6, fontSize: 10 }}>
      {children}
    </PatriaTitle>
  );
}

// ── Loading spinner ────────────────────────────────────────────────────────────
function Spinner({ small }: { small?: boolean }) {
  const size = small ? 20 : 32;
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        border: `2px solid rgba(32,68,220,0.15)`,
        borderTopColor: "#2044DC",
        animation: "spin 0.8s linear infinite",
      }}
    />
  );
}

// ── Empty / placeholder ───────────────────────────────────────────────────────
function EmptyState() {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        color: "rgba(13,13,56,0.45)",
      }}
    >
      <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="20" stroke="rgba(13,13,56,0.10)" strokeWidth="2" />
        <path d="M16 24h16M24 16v16" stroke="rgba(13,13,56,0.28)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "rgba(13,13,56,0.62)", marginBottom: 4 }}>
          Select a company
        </div>
        <div style={{ fontSize: 12, color: "rgba(13,13,56,0.45)" }}>
          Choose a ticker from the sidebar to explore its deep dive
        </div>
      </div>
    </div>
  );
}

// ── Active Weight Badge ───────────────────────────────────────────────────────

const FUND_DISPLAY_NAMES: Record<string, string> = {
  Moneda_Renta_Variable:                   "MRV",
  "Moneda_Latin_America_Equities_(LX)":    "LA Equities (LX)",
  "Moneda_Latin_America_Small_Cap_(LX)":   "LA Small Cap (LX)",
  Pionero:                                 "Pionero",
  Orange:                                  "Orange",
  Glory:                                   "Glory",
  Mercer:                                  "Mercer",
  Patria_Long_Biased_Master_FIM:           "Patria LB",
  Patria_LO_Master_FIA:                    "Patria LO",
};

function fmtPct(v: number | null): string {
  if (v == null) return "—";
  const pct = Number(v) * 100;
  return (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%";
}

function fmtFundPct(v: number | null): string {
  if (v == null) return "—";
  // portfolioWeight is stored as a decimal (e.g. 0.035 → 3.50%)
  const pct = Number(v) * 100;
  return pct.toFixed(2) + "%";
}

function owColor(v: number | null): { text: string; bg: string; border: string } {
  const n = v == null ? null : Number(v);
  if (n == null || n === 0) return { text: "rgba(13,13,56,0.62)", bg: "rgba(13,13,56,0.10)", border: "rgba(13,13,56,0.22)" };
  return n > 0
    ? { text: "#001EAF", bg: "rgba(0,30,175,0.10)",  border: "rgba(0,30,175,0.25)"  }
    : { text: "#F8485E", bg: "rgba(248,72,94,0.10)",  border: "rgba(248,72,94,0.25)"  };
}

function ActiveWeightBadge({ weights }: { weights: PortfolioWeightSnap[] }) {
  if (weights.length === 0) return null;

  return (
    <div style={{
      display:       "flex",
      flexDirection: "column",
      gap:           6,
      fontFamily:    FONT_SECONDARY,
      fontVariantNumeric: "tabular-nums",
      background:    "#F5F7FD",
      border:        "1px solid rgba(13,13,56,0.08)",
      borderRadius:  10,
      padding:       "10px 14px",
      minWidth:      0,
    }}>
      {/* Label */}
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.10em", color: "rgba(13,13,56,0.45)", textTransform: "uppercase" }}>
        Portfolio Positioning
      </div>

      {/* Table — `minWidth` en la grilla y no `1fr` a secas: con cuatro fondos en
          un teléfono cada columna quedaba en 55px y "OW/UW −1.2%" se partía en
          dos líneas. Con el mínimo, la grilla desborda y el envoltorio arrastra. */}
      <div className="scroll-x">
        <div style={{ display: "grid", gridTemplateColumns: `80px repeat(${weights.length}, minmax(64px, 1fr))`, gap: "3px 10px", alignItems: "center", minWidth: "min-content" }}>

        {/* Header row — fund display names */}
        <div style={{ fontSize: 9, color: "rgba(13,13,56,0.45)" }} />
        {weights.map((w) => (
          <div key={w.fundName} style={{ fontSize: 10, fontWeight: 700, color: "rgba(13,13,56,0.62)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textAlign: "center" }}>
            {FUND_DISPLAY_NAMES[w.fundName] ?? w.fundName.replace(/_/g, " ")}
          </div>
        ))}

        {/* Fund weight row */}
        <div style={{ fontSize: 11, color: "rgba(13,13,56,0.45)", whiteSpace: "nowrap" }}>Fund %</div>
        {weights.map((w) => (
          <div key={w.fundName} style={{ fontSize: 10, color: "rgba(13,13,56,0.62)", fontWeight: 600, textAlign: "center" }}>
            {fmtFundPct(w.portfolioWeight)}
          </div>
        ))}

        {/* Active weight row */}
        <div style={{ fontSize: 11, color: "rgba(13,13,56,0.45)", whiteSpace: "nowrap" }}>OW/UW</div>
        {weights.map((w) => {
          const c = owColor(w.overweight);
          return (
            <div key={w.fundName} style={{
              display:        "flex",
              alignItems:     "center",
              justifyContent: "center",
              fontSize:       10,
              fontWeight:     800,
              color:          c.text,
              background:     c.bg,
              border:         `1px solid ${c.border}`,
              borderRadius:   4,
              padding:        "2px 6px",
              whiteSpace:     "nowrap",
              textAlign:      "center",
            }}>
              {fmtPct(w.overweight)}
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

function CompaniesPageContent() {
  const searchParams = useSearchParams();
  const isAdmin = useIsAdmin();
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  // Resto de empresas_industrias_v2 (sin datos de deep dive): no se lista, sólo
  // alimenta el buscador del sidebar.
  const [universe, setUniverse] = useState<CompanyListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);

  const [selectedItem, setSelectedItem] = useState<CompanyListItem | null>(null);
  const selectedTickerRef = useRef<string | null>(null);   // siempre al día, también antes del re-render
  const [deepDive, setDeepDive] = useState<DeepDivePayload | null>(null);
  const [diveLoading, setDiveLoading] = useState(false);
  const [diveError, setDiveError] = useState<string | null>(null);
  // Consensus Estimates es la pestaña de entrada: es donde vive el gráfico de
  // valuación histórica y lo primero que se mira al abrir una empresa.
  const [analysisTab, setAnalysisTab] = useState<"model" | "consensus" | "reports" | "research">("consensus");
  const [tickerNotFound, setTickerNotFound] = useState<string | null>(null);
  // Uploaded docs keyed by ticker → array of {url, label}
  const [companyDocs, setCompanyDocs] = useState<Record<string, { url: string; label: string }[]>>({});

  // Bajo 1024px el panel de empresas no cabe al lado del contenido: 220px de
  // lista + un deep dive de gráficos y tablas en 768px deja las dos cosas
  // ilegibles. Pasa a ser un cajón que se abre desde la barra de la empresa.
  const compact = useCompact();
  const [pickerOpen, setPickerOpen] = useState(false);

  // Fetch company list once, then auto-select from ?ticker= param, CCU, or first
  useEffect(() => {
    const tickerParam = searchParams.get("ticker");
    const tabParam    = searchParams.get("tab");
    fetch("/api/companies/list")
      .then((r) => r.json())
      .then((d: { companies?: CompanyListItem[]; universe?: CompanyListItem[] }) => {
        const list  = d.companies ?? [];
        const extra = d.universe ?? [];
        setCompanies(list);
        setUniverse(extra);
        if (list.length > 0) {
          // companies/list entrega tickers en MAYÚSCULAS (empresas_industrias_v2) → comparar
          // sin distinguir mayúsculas para que cualquier origen (URL, ConsensusCheckTable…) case.
          // El deep link también resuelve contra `universe`: si el ticker existe en la
          // maestra se abre (vacío) en vez de caer en el banner de "not found".
          const found = tickerParam
            ? [...list, ...extra].find((c) => c.ticker.toUpperCase() === tickerParam.toUpperCase())
            : null;
          if (tickerParam && !found) {
            setTickerNotFound(tickerParam);
            // Don't navigate — leave page in empty state
          } else {
            const defaultItem = found ?? list.find((c) => c.ticker.toUpperCase() === "CCU CI EQUITY") ?? list[0];
            handleSelect(defaultItem);
          }
          if (tabParam === "model" || tabParam === "consensus" || tabParam === "research"
              || tabParam === "reports") {
            setAnalysisTab(tabParam);
          }
        }
      })
      .catch(() => setCompanies([]))
      .finally(() => setListLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);  // handleSelect is stable (useCallback with no deps) — intentionally omitted

  // Fetch deep dive when ticker changes
  const handleSelect = useCallback((item: CompanyListItem) => {
    setSelectedItem(item);
    selectedTickerRef.current = item.ticker;
    setDiveLoading(true);
    setDiveError(null);
    setDeepDive(null);
    setAnalysisTab("consensus");

    // tickerPath y no el ticker crudo: "AGUAS/A CI EQUITY" trae "/", que partía la URL en
    // /api/companies/AGUAS/A CI EQUITY → ruta inexistente → 404 (ver lib/issuer.ts).
    fetch(`/api/companies/${tickerPath(item.ticker)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: DeepDivePayload) => setDeepDive(d))
      .catch((e) => setDiveError(String(e)))
      .finally(() => setDiveLoading(false));
  }, []);

  // Elegir en el panel deja la empresa en la URL. Sin esto, buscar con la lupa del navbar la
  // misma empresa que ya figuraba en ?ticker= no cambiaría la URL y no pasaría nada.
  const selectFromSidebar = useCallback((item: CompanyListItem) => {
    handleSelect(item);
    setTickerNotFound(null);
    window.history.replaceState(null, "", `/companies?ticker=${encodeURIComponent(item.ticker)}`);
  }, [handleSelect]);

  // La lupa del navbar navega a /companies?ticker=…: si ya estamos acá, la página no se
  // vuelve a montar y hay que reaccionar al cambio de parámetro.
  const urlTicker = searchParams.get("ticker")?.toUpperCase() ?? null;
  useEffect(() => {
    if (!urlTicker || urlTicker === selectedTickerRef.current?.toUpperCase()) return;
    const item = [...companies, ...universe].find((c) => c.ticker.toUpperCase() === urlTicker);
    if (!item) return;   // lista sin cargar, o ticker inexistente (lo avisa la carga inicial)
    handleSelect(item);
    setTickerNotFound(null);
  }, [urlTicker, companies, universe, handleSelect]);

  // Derived values for analyst donut + header
  // Price and date come from priceRange52w — it holds the real market snapshot date
  const latestPriceRange = deepDive?.priceRange52w ?? null;
  const latestPrice      = latestPriceRange?.pxLast ?? deepDive?.priceVsEarnings.at(-1)?.pxLast ?? null;
  const latestPriceDate  = latestPriceRange?.date   ?? null;

  function fmtHeaderPrice(v: number): string {
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtHeaderDate(iso: string): string {
    const d = new Date(iso + "T12:00:00");
    const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  }

  // Suppress unused warning — setCompanyDocs kept for future upload feature
  void setCompanyDocs;

  return (
    <>
      {/* Spin keyframe — injected once */}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* `dvh` y no `vh`: en Safari móvil `100vh` mide la ventana sin la barra de
          direcciones, así que el pie del panel (el contador de empresas) queda
          debajo del borde visible y no se puede llegar nunca. */}
      <div style={{ display: "flex", height: "calc(100dvh - var(--nav-h))", overflow: "hidden" }}>
        {/* ── Sidebar ───────────────────────────────────────────────────────── */}
        {!compact && (
          <div style={{ width: 220, flexShrink: 0, overflow: "hidden" }}>
            <CompanySidebar
              companies={companies}
              universe={universe}
              selectedTicker={selectedItem?.ticker ?? null}
              onSelect={selectFromSidebar}
              loading={listLoading}
            />
          </div>
        )}

        {/* ── Sidebar como cajón, bajo 1024px ───────────────────────────────── */}
        {compact && pickerOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Elegir empresa"
            style={{ position: "fixed", inset: 0, zIndex: 90, display: "flex" }}
          >
            <div style={{ width: "min(300px, 84vw)", flexShrink: 0, background: "#F5F7FD", boxShadow: "8px 0 34px rgba(13,13,56,0.18)" }}>
              <CompanySidebar
                companies={companies}
                universe={universe}
                selectedTicker={selectedItem?.ticker ?? null}
                onSelect={(item) => { selectFromSidebar(item); setPickerOpen(false); }}
                loading={listLoading}
              />
            </div>
            <div
              onClick={() => setPickerOpen(false)}
              style={{ flex: 1, background: "rgba(13,13,56,0.42)", backdropFilter: "blur(2px)" }}
            />
          </div>
        )}

        {/* ── Main content ──────────────────────────────────────────────────── */}
        <div
          className="companies-main"
          style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: "20px 24px", display: "flex", flexDirection: "column", gap: 0 }}
        >
          {/* Barra de empresa — sólo bajo 1024px. Reemplaza al panel lateral como
              punto de entrada: dice qué empresa está abierta y abre el cajón. */}
          {compact && (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              style={{
                display: "flex", alignItems: "center", gap: 9, width: "100%",
                minHeight: 44, padding: "0 12px", marginBottom: 14, flexShrink: 0,
                borderRadius: 10, cursor: "pointer", textAlign: "left",
                background: "#fff", border: "1px solid rgba(13,13,56,0.10)",
                boxShadow: "0 1px 4px rgba(13,13,56,0.06)",
              }}
            >
              <PanelLeft size={15} style={{ flexShrink: 0, color: PATRIA.kingBlue }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 700, color: PATRIA.darkBlue }}>
                {selectedItem?.nombre ?? "Elegir empresa"}
              </span>
              <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(13,13,56,0.45)" }}>
                Cambiar
              </span>
            </button>
          )}


          {/* Alerta de admin, arriba de todo: tickers con modelos o consensus cargados que
              no existen en la maestra y por eso no salen en el sidebar. Va acá y no dentro
              del tab de modelos porque ahí quedaba a cuatro clicks (elegir compañía → tab →
              scrollear al pie → desplegar) y en la práctica no se veía. */}
          {isAdmin && (
            <div style={{ marginBottom: 16 }}>
              <UnmappedTickersAlert />
            </div>
          )}

          {/* No selection */}
          {!selectedItem && !diveLoading && <EmptyState />}

          {/* Loading */}
          {diveLoading && (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                <Spinner />
                <span style={{ fontSize: 12, color: "rgba(13,13,56,0.45)", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>
                  Loading {selectedItem?.ticker}...
                </span>
              </div>
            </div>
          )}

          {/* Error */}
          {diveError && (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  background: "rgba(248,72,94,0.06)",
                  border: "1px solid rgba(248,72,94,0.15)",
                  borderRadius: 10,
                  padding: "20px 28px",
                  textAlign: "center",
                }}
              >
                <div style={{ color: "#F8485E", fontSize: 13, marginBottom: 8 }}>
                  Failed to load data for {selectedItem?.ticker}
                </div>
                <div style={{ color: "rgba(13,13,56,0.45)", fontSize: 11 }}>{diveError}</div>
              </div>
            </div>
          )}

          {/* Ticker not found banner */}
          {tickerNotFound && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              flexWrap: "wrap", gap: 12, marginBottom: 16, padding: "10px 16px", borderRadius: 9,
              background: "rgba(255,107,6,0.07)", border: "1px solid rgba(255,107,6,0.28)",
            }}>
              <span style={{ fontSize: 12, color: "#FF6B06" }}>
                Ticker <strong style={{ fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{tickerNotFound}</strong> was not found in Company Profiles — no deep dive data available.
              </span>
              <button
                onClick={() => setTickerNotFound(null)}
                style={{ background: "transparent", border: "none", cursor: "pointer", color: "#FF6B06", fontSize: 16, lineHeight: 1, padding: "0 4px" }}
              >
                ×
              </button>
            </div>
          )}

          {/* Dashboard — only when data is ready */}
          {deepDive && !diveLoading && (
            <>
              {/* ══ Company header ══════════════════════════════════════════════ */}
              <div style={{ marginBottom: 20 }}>

                {/* ── Band 1: Identifiers row ── */}
                <div style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  flexWrap: "wrap",
                  background: PATRIA.darkBlue,
                  borderRadius: 10,
                  padding: "14px 18px",
                  marginBottom: 16,
                }}>

                  {/* Ticker */}
                  <h1 style={{
                    fontSize: 28,
                    fontWeight: 700,
                    color: PATRIA.white,
                    letterSpacing: "0.01em",
                    textTransform: "uppercase",
                    fontFamily: FONT_PRIMARY,
                    lineHeight: 1,
                    margin: 0,
                  }}>
                    {selectedItem?.nombre}
                  </h1>

                  {/* Price chip */}
                  {latestPrice != null && (
                    <span style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                      background: "rgba(255,255,255,0.10)",
                      border: "1px solid rgba(255,255,255,0.18)",
                      borderRadius: 9,
                      padding: "4px 12px 4px 9px",
                    }}>
                      {/* Punto de dato vivo: sobre fondo oscuro el positivo es turquesa. */}
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: PATRIA.turquoise, boxShadow: `0 0 6px ${PATRIA.turquoise}`, flexShrink: 0 }} />
                      <span style={{ fontSize: 22, fontWeight: 700, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", color: PATRIA.white, lineHeight: 1, letterSpacing: "-0.02em" }}>
                        {fmtHeaderPrice(latestPrice)}
                      </span>
                    </span>
                  )}

                  {/* "As of" badge */}
                  {latestPriceDate && (
                    <span style={{
                      fontSize: 11, fontWeight: 600, color: TEXT_ON_DARK.label,
                      background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.16)",
                      borderRadius: 6, padding: "3px 9px",
                      fontFamily: FONT_SECONDARY, letterSpacing: "0.01em",
                      whiteSpace: "nowrap",
                    }}>
                      As of {fmtHeaderDate(latestPriceDate)}
                    </span>
                  )}

                  {/* Separator dot */}
                  {selectedItem?.nombre && (
                    <span style={{ width: 4, height: 4, borderRadius: "50%", background: "rgba(255,255,255,0.35)", flexShrink: 0 }} />
                  )}

                  {/* Company full name */}
                  {selectedItem?.nombre && (
                    <span style={{
                      fontSize: 18,
                      fontWeight: 600,
                      color: TEXT_ON_DARK.label,
                      letterSpacing: "-0.01em",
                      fontFamily: FONT_SECONDARY,
                    }}>
                      {deepDive.ticker}
                    </span>
                  )}

                </div>

                {/* ── Band 2: Description + Portfolio grid ── */}
                {/* 7 + 5 columnas en escritorio; apilado bajo 1024px, porque una
                    descripción en 5 columnas de un iPad en vertical son cuatro
                    palabras por línea. */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">

                  {/* Description — 7 cols */}
                  <div className={deepDive.portfolioWeights.length > 0 ? "lg:col-span-7" : "lg:col-span-12"}>
                    {deepDive.companyDescription ? (
                      <p style={{ fontSize: 14, color: "rgba(13,13,56,0.62)", margin: 0, lineHeight: 1.8 }}>
                        {deepDive.companyDescription}
                      </p>
                    ) : (
                      <p style={{ fontSize: 13, color: "rgba(13,13,56,0.28)", margin: 0, fontStyle: "italic" }}>
                        No description available.
                      </p>
                    )}
                  </div>

                  {/* Portfolio Positioning — 5 cols */}
                  {deepDive.portfolioWeights.length > 0 && (
                    <div className="lg:col-span-5 min-w-0">
                      <ActiveWeightBadge weights={deepDive.portfolioWeights} />
                    </div>
                  )}
                </div>

                {/* Attached reports */}
                {(companyDocs[selectedItem?.ticker ?? ""] ?? []).length > 0 && (
                  <div style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.10em", color: "rgba(13,13,56,0.45)", textTransform: "uppercase" }}>
                      Attached
                    </span>
                    {(companyDocs[selectedItem?.ticker ?? ""] ?? []).map((doc) => (
                      <a
                        key={doc.url}
                        href={doc.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 5,
                          fontSize: 11, fontWeight: 600, color: "#2044DC",
                          background: "rgba(32,68,220,0.07)", border: "1px solid rgba(32,68,220,0.18)",
                          borderRadius: 6, padding: "3px 10px", textDecoration: "none",
                          maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
                          <path d="M2 10h8M6 2v6M3 5l3-3 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                        {doc.label}
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* ══ Analysis tab bar ════════════════════════════════════════════ */}
              {/* tab-rail: las 4 pestañas no entran en un teléfono y empujaban el panel
                  entero en horizontal; así scrollean solas. */}
              <div className="tab-rail" style={{
                display:      "flex",
                gap:          0,
                borderBottom: "1px solid rgba(13,13,56,0.08)",
                marginBottom: 20,
                flexShrink:   0,
              }}>
                {(["model", "consensus", "reports", "research"] as const).map((tab) => {
                  const active = analysisTab === tab;
                  const LABELS = { model: "Analyst Models", consensus: "Consensus Estimates", reports: "Related Reports", research: "Research Notes" };
                  const label  = LABELS[tab];
                  return (
                    <button
                      key={tab}
                      onClick={() => setAnalysisTab(tab)}
                      style={{
                        padding:         "9px 20px",
                        fontSize:        12,
                        fontWeight:      active ? 700 : 500,
                        color:           active ? "#2044DC" : "rgba(13,13,56,0.62)",
                        background:      "transparent",
                        border:          "none",
                        borderBottom:    active ? "2px solid #2044DC" : "2px solid transparent",
                        cursor:          "pointer",
                        outline:         "none",
                        transition:      "all 0.12s",
                        letterSpacing:   "0.01em",
                        whiteSpace:      "nowrap",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* ══ Analyst Models tab ══════════════════════════════════════════ */}
              {analysisTab === "model" && (
                <>
                  {selectedItem!.kind === "bank" ? (
                    <BankModelExplorer
                      ticker={selectedItem!.ticker}
                      consensusEstimates={deepDive.consensusEstimates}
                    />
                  ) : (
                    <ModelExplorer
                      ticker={selectedItem!.ticker}
                      consensusEstimates={deepDive.consensusEstimates}
                      valuationHistory={deepDive.valuationHistory}
                    />
                  )}

                </>
              )}

              {/* ══ Consensus Estimates tab ═════════════════════════════════════ */}
              {analysisTab === "consensus" && (
                <>
              {/* ── ROW 1: Historical Valuation (3/4) + Market Snapshot (1/4) ── */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-4">
                <div className="lg:col-span-3" style={{ ...CARD, minHeight: 320 }}>
                  <SectionLabel>Historical Valuation</SectionLabel>
                  {deepDive.valuationHistory.length > 0 ? (
                    <div style={{ height: 260 }}>
                      {/* ticker + nombre habilitan el buscador de comparables del
                          gráfico: es la empresa base que se excluye de la búsqueda
                          y la que rotula la leyenda al superponer otras. */}
                      <ValuationChart
                        data={deepDive.valuationHistory}
                        ticker={selectedItem?.ticker}
                        companyName={selectedItem?.nombre}
                      />
                    </div>
                  ) : (
                    <div style={{ height: 260, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(13,13,56,0.28)", fontSize: 12 }}>
                      No valuation history data
                    </div>
                  )}
                </div>

                <div className="lg:col-span-1" style={{ ...CARD }}>
                  <SectionLabel>Market Snapshot</SectionLabel>
                  <KPICards
                    priceRange={latestPriceRange}
                    shortInterest={deepDive.shortInterest}
                    liquidity={deepDive.liquidity}
                    ticker={selectedItem?.ticker}
                    onSelectTicker={(t) => {
                      const item = [...companies, ...universe].find((c) => c.ticker === t);
                      if (item) selectFromSidebar(item);
                    }}
                  />
                </div>
              </div>

              {/* ── ROW 2: Consensus Evolution (2/5) + Estimate Momentum (3/5) ── */}
              <div className="grid grid-cols-1 lg:grid-cols-5 items-stretch gap-4 mb-4">
                <div className="lg:col-span-2 flex flex-col" style={{ ...CARD }}>
                  <SectionLabel>Consensus Evolution</SectionLabel>
                  <div style={{ flex: 1, minHeight: 0 }}>
                    <ConsensusChart data={deepDive.consensusEstimates} ticker={selectedItem?.ticker} />
                  </div>
                </div>

                <div className="lg:col-span-3 flex flex-col" style={{ ...CARD }}>
                  <SectionLabel>Estimate Momentum — Consensus Revisions</SectionLabel>
                  <ConsensusMomentumCards data={deepDive.consensusEstimates} totalReturn={deepDive.totalReturn} priceRange={latestPriceRange} />
                </div>
              </div>

              {/* ── ROW 3: Sell Side Sentiment (1/3) + Price vs Earnings (2/3) ─── */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-4">
                <div className="lg:col-span-1" style={{ ...CARD }}>
                  <SectionLabel>Sell Side Sentiment</SectionLabel>
                  <AnalystDonut
                    analystRec={deepDive.analystRec}
                    targetPrice={deepDive.analystRec?.targetPrice ?? null}
                    currentPrice={latestPrice}
                  />
                </div>

                <div className="lg:col-span-2" style={{ ...CARD }}>
                  <SectionLabel>Price vs Earnings Estimates</SectionLabel>
                  <div style={{ height: 220 }}>
                    <PriceEarningsChart data={deepDive.priceVsEarnings} consensus={deepDive.consensusEstimates} />
                  </div>
                </div>
              </div>

                </>
              )} {/* end consensus tab */}

              {/* ══ Related Reports tab ══════════════════════════════════════════ */}
              {analysisTab === "reports" && (
                <div style={{ ...CARD, marginBottom: 24 }}>
                  <RelatedReports ticker={selectedItem?.ticker ?? null} />
                </div>
              )}

              {/* ══ Research Notes tab ═══════════════════════════════════════════ */}
              {analysisTab === "research" && (
                <ResearchNotesPanel ticker={selectedItem?.ticker ?? null} />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default function CompaniesPage() {
  return (
    <Suspense>
      <CompaniesPageContent />
    </Suspense>
  );
}