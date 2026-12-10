"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Clock, Eye, EyeOff, MessageSquareText, Search, X } from "lucide-react";
import ModelUpdateCell from "@/components/latam/ModelUpdateCell";
import { isStale, STALE_STYLE } from "@/lib/modelFreshness";
import type { ConsensusCheckPayload, ConsensusCheckRow } from "@/app/api/latam/consensus-check/route";
import type { SheetDef } from "@/lib/exportExcel";
import ExportButtons from "@/components/ExportButtons";
import { FONT_SECONDARY, PATRIA } from "@/lib/patriaTheme";
import { countryName } from "@/lib/countryNames";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { usePhone } from "@/lib/useBreakpoint";

// ── Palette ────────────────────────────────────────────────────────────────────
const C = {
  HDR_BG:  "#001EAF",
  HDR_TXT: "#FFFFFF",
  // Opaco (king-blue al 10% ya compuesto sobre blanco): el encabezado queda fijo al hacer
  // scroll y con transparencia se verían las filas pasando por debajo.
  SUB_BG:  "#E9ECFC",
  SUB_TXT: "#001EAF",
  BDR:     "rgba(13,13,56,0.28)",
  ROW_ALT: "#F5F7FD",
  ROW_HOV: "rgba(32,68,220,0.06)",
  POS_BG:  "rgba(0,30,175,0.12)",
  POS_TXT: "#001EAF",
  NEG_BG:  "rgba(248,72,94,0.10)",
  NEG_TXT: "#F8485E",
  NIL_TXT: "rgba(13,13,56,0.45)",
};

// ── Helpers ────────────────────────────────────────────────────────────────────
function fmtNum(v: number | null): string {
  if (v == null) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function fmtConNum(v: number | null): string {
  if (v == null) return "—";
  return (v / 1_000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function fmtPct(v: number | null): string {
  if (v == null) return "—";
  return (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
}

// Múltiplos: 0.0x, misma nomenclatura que los explorers del deep-dive.
function fmtMult(v: number | null): string {
  if (v == null) return "—";
  return v.toFixed(1) + "x";
}

// TP del modelo: moneda del analista. Sin decimales para precios de 3+ cifras (CLP, BRL
// grandes); con un decimal bajo 100, donde el redondeo a entero se come el upside.
function tpDecimals(v: number): number {
  return Math.abs(v) < 100 ? 1 : 0;
}
function fmtTp(v: number | null): string {
  if (v == null) return "—";
  const d = tpDecimals(v);
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

function fmtUpside(v: number | null): { text: string; color: string } {
  if (v == null) return { text: "—", color: C.NIL_TXT };
  const pct = v * 100;
  return {
    text:  (pct >= 0 ? "+" : "") + pct.toFixed(1) + "%",
    color: pct > 0.1 ? C.POS_TXT : pct < -0.1 ? C.NEG_TXT : "rgba(13,13,56,0.62)",
  };
}

function varPct(moneda: number | null, consensusRaw: number | null): number | null {
  if (moneda == null || consensusRaw == null || consensusRaw === 0) return null;
  const consensus = consensusRaw / 1_000;
  return ((moneda - consensus) / Math.abs(consensus)) * 100;
}

// ── Unit scaling (DIFERIDO — pendiente de un modelo real con `unit`) ──────────────
// `unit` (ModelHeader, ahora disponible en row.unit) declara cómo subió los números el
// analista:  "mn" = millones · "000 mn" = miles de millones.
// Hipótesis a confirmar con el primer ejemplo: "000 mn" ⇒ el consenso (en mn) se divide por
// 1000;  "mn" ⇒ sin división. HOY la metodología vigente funciona (el server normaliza el
// consenso a 1000× el modelo y el cliente divide por 1000 en fmtConNum/varPct), así que esto
// NO se cablea todavía.
// TODO: con un ejemplo subido, reemplazar el ÷1000 fijo por:
//   const k = row.unit != null ? unitFactor(row.unit) : 1000;   // dividir el consenso por k
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function unitFactor(unit: string | null): number {
  return unit === "000 mn" ? 1000 : 1;
}

function shortTicker(ticker: string): string {
  return ticker.replace(/ Equity$/i, "").trim();
}

function fmtDate(iso: string): string {
  const d = new Date(iso + "T12:00:00");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(2);
  return `${dd}/${mm}/${yy}`;
}

// ── Leyenda de "Update As Of" ──────────────────────────────────────────────────
// Discreta, al lado de "Prices as of": explica los dos marcadores de la columna y cuenta
// cuántos hay en lo filtrado. No aparece si no hay nada que marcar.
function UpdateLegend({ stale, withNote }: { stale: number; withNote: number }) {
  if (!stale && !withNote) return null;
  const item: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5 };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 14, fontSize: 11, color: "rgba(13,13,56,0.62)", fontFamily: FONT_SECONDARY }}>
      {stale > 0 && (
        <span title="Modelos con más de 3 meses desde la última actualización"
          style={{ ...item, padding: "3px 9px", borderRadius: 6, background: STALE_STYLE.bg, border: `1px solid ${STALE_STYLE.border}`, color: STALE_STYLE.text, fontWeight: 700 }}>
          <Clock size={12} strokeWidth={2.6} />
          <b style={{ fontVariantNumeric: "tabular-nums", fontWeight: 800 }}>{stale}</b> modelos con más de 3 meses sin actualizar
        </span>
      )}
      {withNote > 0 && (
        <span style={item} title="Clic en el ícono de la columna Update As Of para leer el comentario">
          <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 16, height: 16, borderRadius: 4, background: "rgba(32,68,220,0.07)", border: "1px solid rgba(32,68,220,0.28)", color: PATRIA.kingBlue }}>
            <MessageSquareText size={9} strokeWidth={2.2} />
          </span>
          <b style={{ color: PATRIA.kingBlue, fontVariantNumeric: "tabular-nums" }}>{withNote}</b> con contexto de la actualización
        </span>
      )}
    </span>
  );
}

// ── Recommendation badge ───────────────────────────────────────────────────────
function ReccBadge({ recc }: { recc: string | null }) {
  if (!recc) return <span style={{ color: C.NIL_TXT, fontSize: 11 }}>—</span>;
  const u     = recc.toUpperCase();
  const isBuy  = u.includes("BUY") || u === "OW";
  const isSell = u.includes("SELL") || u === "UW";
  const color  = isBuy ? "#2044DC" : isSell ? "#F8485E" : "rgba(13,13,56,0.62)";
  const bg     = isBuy ? "rgba(32,68,220,0.10)" : isSell ? "rgba(248,72,94,0.10)" : "rgba(13,13,56,0.10)";
  const border = isBuy ? "rgba(32,68,220,0.25)" : isSell ? "rgba(248,72,94,0.25)" : "rgba(13,13,56,0.22)";
  return (
    <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "0.06em", padding: "2px 7px", borderRadius: 4, background: bg, color, border: `1px solid ${border}` }}>
      {u}
    </span>
  );
}

// ── Cell components ────────────────────────────────────────────────────────────
function NumCell({ v }: { v: number | null }) {
  return (
    <td style={{
      textAlign:   "right",
      padding:     "5px 10px",
      fontSize:    12,
      fontFamily:  FONT_SECONDARY,
      color:       v == null ? C.NIL_TXT : "#0D0D38",
      borderRight: `1px solid ${C.BDR}`,
      whiteSpace:  "nowrap",
    }}>
      {fmtNum(v)}
    </td>
  );
}

function ConNumCell({ v }: { v: number | null }) {
  return (
    <td style={{
      textAlign:   "right",
      padding:     "5px 10px",
      fontSize:    12,
      fontFamily:  FONT_SECONDARY,
      color:       v == null ? C.NIL_TXT : "#0D0D38",
      borderRight: `1px solid ${C.BDR}`,
      whiteSpace:  "nowrap",
    }}>
      {fmtConNum(v)}
    </td>
  );
}

// Múltiplos del modelo (EV/EBITDA, P/E): mismo cuerpo que NumCell, formato 0.0x.
function MultCell({ v }: { v: number | null }) {
  return (
    <td style={{
      textAlign:   "right",
      padding:     "5px 10px",
      fontSize:    12,
      fontFamily:  FONT_SECONDARY,
      color:       v == null ? C.NIL_TXT : "#0D0D38",
      borderRight: `1px solid ${C.BDR}`,
      whiteSpace:  "nowrap",
    }}>
      {fmtMult(v)}
    </td>
  );
}

function VarCell({ moneda, consensus }: { moneda: number | null; consensus: number | null }) {
  const v   = varPct(moneda, consensus);
  const bg  = v == null ? "transparent" : v > 0 ? C.POS_BG  : v < 0 ? C.NEG_BG  : "transparent";
  const col = v == null ? C.NIL_TXT    : v > 0 ? C.POS_TXT : v < 0 ? C.NEG_TXT : "rgba(13,13,56,0.62)";
  return (
    <td style={{
      textAlign:   "center",
      padding:     "5px 8px",
      fontSize:    11,
      fontFamily:  FONT_SECONDARY,
      fontWeight:  v != null ? 700 : 400,
      color:       col,
      background:  bg,
      borderRight: `1px solid ${C.BDR}`,
      whiteSpace:  "nowrap",
    }}>
      {fmtPct(v)}
    </td>
  );
}

// ── Th helper ─────────────────────────────────────────────────────────────────
function Th({
  children, rowSpan, colSpan, level, sticky, stickyLeft, sortKey, sortBy, sortDir, onSort,
}: {
  children:    React.ReactNode;
  rowSpan?:    number;
  colSpan?:    number;
  level:       0 | 1 | 2;
  sticky?:     boolean;
  stickyLeft?: number;
  sortKey?:    string;
  sortBy?:     string;
  sortDir?:    "asc" | "desc";
  onSort?:     (key: string) => void;
}) {
  const isSorted  = sortKey != null && sortBy === sortKey;
  const clickable = sortKey != null && onSort != null;
  return (
    <th
      rowSpan={rowSpan}
      colSpan={colSpan}
      onClick={clickable ? () => onSort!(sortKey!) : undefined}
      style={{
        padding:       level === 0 ? "8px 10px" : level === 1 ? "5px 10px" : "4px 8px",
        fontWeight:    level < 2 ? 700 : 600,
        fontSize:      level === 0 ? 11 : 10,
        letterSpacing: level === 0 ? "0.06em" : level === 1 ? "0.04em" : 0,
        textTransform: (level < 2 ? "uppercase" : "none") as React.CSSProperties["textTransform"],
        textAlign:     "center",
        whiteSpace:    "nowrap",
        borderRight:   `1px solid ${level === 0 ? "rgba(255,255,255,0.20)" : C.BDR}`,
        borderBottom:  `1px solid ${C.BDR}`,
        background:    level === 0 ? C.HDR_BG : level === 1 ? C.SUB_BG : "#F5F7FD",
        color:         level === 0 ? C.HDR_TXT : level === 1 ? C.SUB_TXT : "#0D0D38",
        position:      sticky ? "sticky" : undefined,
        left:          stickyLeft != null ? stickyLeft : undefined,
        zIndex:        sticky ? (level === 0 ? 30 : 20) : undefined,
        cursor:        clickable ? "pointer" : undefined,
        userSelect:    clickable ? "none" : undefined,
      }}
    >
      {children}
      {clickable && (
        <span style={{ marginLeft: 4, fontSize: 9, opacity: isSorted ? 1 : 0.35 }}>
          {isSorted ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      )}
    </th>
  );
}


// Shared select style for the filter dropdowns.
const selStyle = (active: boolean): React.CSSProperties => ({
  padding: "6px 12px", borderRadius: 7,
  border: active ? "1px solid rgba(32,68,220,0.30)" : "1px solid rgba(13,13,56,0.12)",
  background: active ? "rgba(32,68,220,0.07)" : "#F5F7FD",
  color: active ? "#001EAF" : "rgba(13,13,56,0.62)",
  fontSize: 12, fontFamily: FONT_SECONDARY, cursor: "pointer", outline: "none",
  minWidth: 150,
});

// ── Sorting ────────────────────────────────────────────────────────────────────
// Cada columna es ordenable. Var% ordena por valor CON SIGNO (sin abs → negativos y
// positivos no se mezclan).
type SortKey =
  | "ticker" | "updateDate" | "recc" | "tp" | "upside" | "upsideModel" | "currency" | "unit"
  | "monEbitda1" | "monEbitda2" | "monNi1" | "monNi2"
  | "conEbitda1" | "conEbitda2" | "conNi1" | "conNi2"
  | "varEbitda1" | "varEbitda2" | "varNi1" | "varNi2"
  | "mulEvEbitda1" | "mulEvEbitda2" | "mulPe1" | "mulPe2";

// ── Column groups ──────────────────────────────────────────────────────────────
// 4 grupos × colSpan 4: dos métricas × (y1, y2) cada uno. Los tres primeros comparan
// EBITDA/NI; el cuarto son los múltiplos del modelo (EV/EBITDA, P/E) al precio vivo.
// "consensus" arranca oculto (toggle en la toolbar): la comparación ya está resumida en
// "Var % vs Consensus", y sin ese bloque la tabla entra sin scroll horizontal.
type ColGroupKey = "moneda" | "consensus" | "var" | "mult";
interface ColGroup {
  key:     ColGroupKey;
  label:   string;
  bg:      string;
  metrics: [string, string];
  cols:    [SortKey, SortKey, SortKey, SortKey];   // orden de display → SortKey
}
// Chips de la vista de teléfono, en orden de uso.
const PHONE_VIEWS: readonly (readonly ["resumen" | ColGroupKey, string])[] = [
  ["resumen", "Resumen"], ["var", "Var % vs Cons."], ["mult", "Múltiplos"], ["moneda", "Moneda"], ["consensus", "Consenso"],
];
const COL_GROUPS: ColGroup[] = [
  { key: "moneda",    label: "Moneda",             bg: C.HDR_BG,  metrics: ["EBITDA", "NI"],     cols: ["monEbitda1",   "monEbitda2",   "monNi1", "monNi2"] },
  { key: "consensus", label: "Consensus",          bg: "#2044DC", metrics: ["EBITDA", "NI"],     cols: ["conEbitda1",   "conEbitda2",   "conNi1", "conNi2"] },
  { key: "var",       label: "Var % vs Consensus", bg: "#001EAF", metrics: ["EBITDA", "NI"],     cols: ["varEbitda1",   "varEbitda2",   "varNi1", "varNi2"] },
  { key: "mult",      label: "Moneda Multiples",   bg: "#0D0D38", metrics: ["EV/EBITDA", "P/E"], cols: ["mulEvEbitda1", "mulEvEbitda2", "mulPe1", "mulPe2"] },
];

// Recomendación → rank (compra alto, venta bajo) para un orden con sentido.
function recRank(recc: string | null): number | null {
  if (!recc) return null;
  const u = recc.toUpperCase();
  if (u.includes("BUY")  || u === "OW" || u.includes("OVERWEIGHT")  || u.includes("OUTPERFORM"))  return 3;
  if (u.includes("SELL") || u === "UW" || u.includes("UNDERWEIGHT") || u.includes("UNDERPERFORM")) return 1;
  if (u.includes("HOLD") || u.includes("NEUTRAL") || u.includes("MARKET") || u.includes("EQUAL"))  return 2;
  return 0;
}

function sortValue(row: ConsensusCheckRow, key: SortKey): number | string | null {
  switch (key) {
    case "ticker":     return row.ticker;
    case "updateDate": return row.updateDate;
    case "recc":        return recRank(row.recc);
    case "tp":          return row.tp;
    case "upside":      return row.upside;
    case "upsideModel": return row.upsideModel;
    case "currency":    return row.currency;
    case "unit":        return row.unit;
    case "monEbitda1": return row.moneda.ebitda1FY;
    case "monEbitda2": return row.moneda.ebitda2FY;
    case "monNi1":     return row.moneda.ni1FY;
    case "monNi2":     return row.moneda.ni2FY;
    case "conEbitda1": return row.consensus.ebitda1FY;
    case "conEbitda2": return row.consensus.ebitda2FY;
    case "conNi1":     return row.consensus.ni1FY;
    case "conNi2":     return row.consensus.ni2FY;
    case "varEbitda1": return varPct(row.moneda.ebitda1FY, row.consensus.ebitda1FY);
    case "varEbitda2": return varPct(row.moneda.ebitda2FY, row.consensus.ebitda2FY);
    case "varNi1":     return varPct(row.moneda.ni1FY,     row.consensus.ni1FY);
    case "varNi2":     return varPct(row.moneda.ni2FY,     row.consensus.ni2FY);
    case "mulEvEbitda1": return row.multiples.evEbitda1FY;
    case "mulEvEbitda2": return row.multiples.evEbitda2FY;
    case "mulPe1":       return row.multiples.pe1FY;
    case "mulPe2":       return row.multiples.pe2FY;
  }
}

function sortRows(rows: ConsensusCheckRow[], by: SortKey, dir: "asc" | "desc"): ConsensusCheckRow[] {
  return [...rows].sort((a, b) => {
    const av = sortValue(a, by);
    const bv = sortValue(b, by);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;   // nulls al final
    if (bv == null) return -1;
    const cmp = typeof av === "number" && typeof bv === "number"
      ? av - bv
      : String(av).localeCompare(String(bv));
    return dir === "asc" ? cmp : -cmp;
  });
}

// ── Main component ─────────────────────────────────────────────────────────────
export default function ConsensusCheckTable() {
  const router = useRouter();
  const [data,          setData]          = useState<ConsensusCheckPayload | null>(null);
  const [loading,       setLoading]       = useState(true);
  const [error,         setError]         = useState(false);
  const [sortBy,        setSortBy]        = useState<SortKey>("updateDate");
  const [sortDir,       setSortDir]       = useState<"asc" | "desc">("desc");
  const [analystFilter,  setAnalystFilter]  = useState("");
  const [countryFilter,  setCountryFilter]  = useState("");
  const [industryFilter, setIndustryFilter] = useState("");
  const [validTickers,  setValidTickers]  = useState<Set<string>>(new Set());
  const [notFoundMsg,   setNotFoundMsg]   = useState<string | null>(null);
  const [showConsensus, setShowConsensus] = useState(false);   // bloque Consensus oculto por defecto

  // Ocultar compañías a los no-admin. El servidor ya no les manda esas filas; el admin
  // las recibe marcadas (`hidden`) y decide si verlas atenuadas o sacarlas de su vista.
  const isAdmin = useIsAdmin();
  // Teléfono: Company + un bloque a la vez (chips). "Resumen" = Rec · TP · Upside Live;
  // el resto son los grupos de columnas completos. Fecha y analista van bajo el ticker.
  const isPhone = usePhone();
  const [phoneView, setPhoneView] = useState<"resumen" | ColGroupKey>("resumen");
  const [showHidden,   setShowHidden]   = useState(true);
  const [togglingHide, setTogglingHide] = useState<string | null>(null);
  const [hideError,    setHideError]    = useState<string | null>(null);

  // Buscador de compañías: filtra la tabla por nombre o ticker y, desde la lista de
  // sugerencias, abre el modelo de la elegida. Los nombres salen de companies/list
  // (nombre_latam), que ya se pide para validar tickers.
  const [search,       setSearch]       = useState("");
  const [searchOpen,   setSearchOpen]   = useState(false);
  const [searchHover,  setSearchHover]  = useState(0);
  const [nameByTicker, setNameByTicker] = useState<Map<string, string>>(new Map());
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    Promise.all([
      fetch("/api/latam/consensus-check").then((r) => r.json()),
      fetch("/api/companies/list").then((r) => r.json()),
    ]).then(([consensus, companies]: [ConsensusCheckPayload & { error?: string }, { companies?: { ticker: string; nombre: string }[] }]) => {
      if (consensus.error) { setError(true); } else { setData(consensus); }
      // companies/list entrega tickers en MAYÚSCULAS (empresas_industrias_v2) →
      // normalizamos el Set para comparar sin distinguir mayúsculas/minúsculas.
      setValidTickers(new Set((companies.companies ?? []).map((c) => c.ticker.toUpperCase())));
      setNameByTicker(new Map((companies.companies ?? []).map((c) => [c.ticker.toUpperCase(), c.nombre])));
      setLoading(false);
    }).catch(() => { setError(true); setLoading(false); });
  }, []);

  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: 60 }}>
        <div style={{
          width: 28, height: 28, borderRadius: "50%",
          border: "2px solid rgba(32,68,220,0.15)", borderTopColor: "#2044DC",
          animation: "spin 0.8s linear infinite",
        }} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div style={{ textAlign: "center", padding: 40, color: "rgba(13,13,56,0.45)", fontSize: 13 }}>
        Failed to load consensus data.
      </div>
    );
  }

  const { rows, year1FY, year2FY, pricesAsOf } = data;
  const y1 = String(year1FY).slice(2) + "e";
  const y2 = String(year2FY).slice(2) + "e";

  const analysts   = Array.from(new Set(rows.map((r) => r.analyst).filter(Boolean) as string[])).sort();
  const countries  = Array.from(new Set(rows.map((r) => r.country).filter(Boolean) as string[])).sort();
  const industries = Array.from(new Set(rows.map((r) => r.industry).filter(Boolean) as string[])).sort();

  const nameOf = (ticker: string) => nameByTicker.get(ticker.trim().toUpperCase()) ?? "";
  const q = search.trim().toLowerCase();
  const matchesSearch = (r: ConsensusCheckRow) =>
    !q || r.ticker.toLowerCase().includes(q) || nameOf(r.ticker).toLowerCase().includes(q);

  const hiddenCount = rows.filter((r) => r.hidden).length;
  const sorted   = sortRows(rows, sortBy, sortDir);
  const filtered = sorted.filter((r) =>
    (showHidden || !r.hidden) &&
    matchesSearch(r) &&
    (!analystFilter  || r.analyst  === analystFilter)  &&
    (!countryFilter  || r.country  === countryFilter)  &&
    (!industryFilter || r.industry === industryFilter)
  );

  // Sugerencias: las que EMPIEZAN con lo escrito primero, luego por nombre.
  const suggestions = q
    ? rows
        .filter(matchesSearch)
        .sort((a, b) => {
          const sa = nameOf(a.ticker).toLowerCase().startsWith(q) || a.ticker.toLowerCase().startsWith(q) ? 0 : 1;
          const sb = nameOf(b.ticker).toLowerCase().startsWith(q) || b.ticker.toLowerCase().startsWith(q) ? 0 : 1;
          return sa - sb || (nameOf(a.ticker) || a.ticker).localeCompare(nameOf(b.ticker) || b.ticker);
        })
        .slice(0, 8)
    : [];

  function handleSort(key: string) {
    const k = key as SortKey;
    if (sortBy === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(k); setSortDir(k === "ticker" || k === "currency" || k === "unit" ? "asc" : "desc"); }
  }

  function toggleConsensus() {
    const next = !showConsensus;
    // Si se oculta la columna por la que está ordenado, volvemos al orden por defecto:
    // un orden por una columna invisible no se puede leer ni deshacer desde el header.
    if (!next && COL_GROUPS[1].cols.includes(sortBy)) { setSortBy("updateDate"); setSortDir("desc"); }
    setShowConsensus(next);
  }

  async function toggleHidden(row: ConsensusCheckRow) {
    const hidden = !row.hidden;
    if (hidden && !window.confirm(`Hide ${shortTicker(row.ticker)} from non-admin users?\n\nThe model keeps loading and admins still see it (dimmed).`)) return;
    setTogglingHide(row.ticker);
    setHideError(null);
    try {
      const res = await fetch("/api/admin/estimates-hidden", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker: row.ticker, hidden }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save");
      setData((prev) => prev && {
        ...prev,
        rows: prev.rows.map((r) => (r.ticker === row.ticker ? { ...r, hidden } : r)),
      });
    } catch (e) {
      setHideError((e as Error).message);
    } finally {
      setTogglingHide(null);
    }
  }

  function handleTickerClick(ticker: string) {
    if (!validTickers.has(ticker.toUpperCase())) {
      setNotFoundMsg(ticker);
      return;
    }
    setNotFoundMsg(null);
    // El deep-dive identifica empresas por el ticker de empresas_industrias_v2 (MAYÚSCULAS) →
    // navegamos con el ticker en mayúsculas para que case con la lista de companies/list.
    router.push(`/companies?ticker=${encodeURIComponent(ticker.toUpperCase())}&tab=model`);
  }

  const thProps = { sortBy, sortDir, onSort: handleSort };

  // Grupos visibles y sus columnas de datos en orden de display (header fila 3 + colSpan).
  const sections = isPhone
    ? COL_GROUPS.filter((g) => g.key === phoneView)
    : COL_GROUPS.filter((g) => showConsensus || g.key !== "consensus");
  const showGroup = (k: ColGroupKey) => sections.some((g) => g.key === k);
  type FixedCol = "date" | "analyst" | "rec" | "tp" | "upModel" | "up" | "ccy";
  const fixedOn = (k: FixedCol) => !isPhone || (phoneView === "resumen" && (k === "rec" || k === "tp" || k === "up"));
  const dataCols = sections.flatMap((g) => g.cols);

  // Una sola hoja para Excel y PDF: lo que está filtrado/ordenado en pantalla.
  function buildSheet(): SheetDef {
    const headers = [
      "Ticker", "Update Date", "Update Context", "Analyst", "Rec", "TP", "Upside @Model", "Upside Live", "CCY", "Unit",
      `Moneda EBITDA ${y1}`, `Moneda EBITDA ${y2}`, `Moneda NI ${y1}`, `Moneda NI ${y2}`,
      `BBG EBITDA ${y1}`,    `BBG EBITDA ${y2}`,    `BBG NI ${y1}`,    `BBG NI ${y2}`,
      `Var EBITDA ${y1}`,    `Var EBITDA ${y2}`,    `Var NI ${y1}`,    `Var NI ${y2}`,
      `EV/EBITDA ${y1}`,     `EV/EBITDA ${y2}`,     `P/E ${y1}`,       `P/E ${y2}`,
    ];
    const rows = filtered.map((r) => [
      shortTicker(r.ticker), r.updateDate, r.updateNote?.note ?? "", r.analyst ?? "", r.recc ?? "",
      r.tp != null ? +r.tp.toFixed(tpDecimals(r.tp)) : null,
      r.upsideModel != null ? +(r.upsideModel * 100).toFixed(2) : null,
      r.upside      != null ? +(r.upside      * 100).toFixed(2) : null,
      r.currency ?? "", r.unit ?? "",
      r.moneda.ebitda1FY, r.moneda.ebitda2FY, r.moneda.ni1FY, r.moneda.ni2FY,
      r.consensus.ebitda1FY != null ? +(r.consensus.ebitda1FY / 1000).toFixed(1) : null,
      r.consensus.ebitda2FY != null ? +(r.consensus.ebitda2FY / 1000).toFixed(1) : null,
      r.consensus.ni1FY    != null ? +(r.consensus.ni1FY     / 1000).toFixed(1) : null,
      r.consensus.ni2FY    != null ? +(r.consensus.ni2FY     / 1000).toFixed(1) : null,
      varPct(r.moneda.ebitda1FY, r.consensus.ebitda1FY) != null ? +varPct(r.moneda.ebitda1FY, r.consensus.ebitda1FY)!.toFixed(1) : null,
      varPct(r.moneda.ebitda2FY, r.consensus.ebitda2FY) != null ? +varPct(r.moneda.ebitda2FY, r.consensus.ebitda2FY)!.toFixed(1) : null,
      varPct(r.moneda.ni1FY,     r.consensus.ni1FY)     != null ? +varPct(r.moneda.ni1FY,     r.consensus.ni1FY)!.toFixed(1)     : null,
      varPct(r.moneda.ni2FY,     r.consensus.ni2FY)     != null ? +varPct(r.moneda.ni2FY,     r.consensus.ni2FY)!.toFixed(1)     : null,
      r.multiples.evEbitda1FY != null ? +r.multiples.evEbitda1FY.toFixed(1) : null,
      r.multiples.evEbitda2FY != null ? +r.multiples.evEbitda2FY.toFixed(1) : null,
      r.multiples.pe1FY       != null ? +r.multiples.pe1FY.toFixed(1)       : null,
      r.multiples.pe2FY       != null ? +r.multiples.pe2FY.toFixed(1)       : null,
    ]);
    return { name: "Estimates vs Consensus", headers, rows };
  }

  return (
    <>
      {/* ── Ticker not found warning ── */}
      {notFoundMsg && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          flexWrap: "wrap", gap: 12, marginBottom: 10, padding: "9px 14px", borderRadius: 8,
          background: "rgba(255,107,6,0.07)", border: "1px solid rgba(255,107,6,0.28)",
        }}>
          <span style={{ fontSize: 12, color: "#FF6B06" }}>
            Ticker <strong style={{ fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{notFoundMsg}</strong> was not found in Company Profiles — no deep dive data available.
          </span>
          <button
            onClick={() => setNotFoundMsg(null)}
            style={{ background: "transparent", border: "none", cursor: "pointer", color: "#FF6B06", fontSize: 16, lineHeight: 1, padding: "0 2px" }}
          >
            ×
          </button>
        </div>
      )}

      {hideError && (
        <div style={{ marginBottom: 10, padding: "8px 14px", borderRadius: 8, fontSize: 12, color: "#F8485E", background: "rgba(248,72,94,0.06)", border: "1px solid rgba(248,72,94,0.20)" }}>
          {hideError}
        </div>
      )}

      {/* ── Toolbar: filtros + download ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0, maxWidth: "100%" }}>
          {/* Buscador de compañías — filtra la tabla; Enter o click abre el modelo */}
          <div ref={searchRef} style={{ position: "relative", width: 280, maxWidth: "100%" }}>
            <Search size={13} style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "#2044DC", pointerEvents: "none" }} />
            <input
              type="text"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setSearchOpen(true); setSearchHover(0); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setSearchHover((h) => Math.min(h + 1, suggestions.length - 1)); }
                if (e.key === "ArrowUp")   { e.preventDefault(); setSearchHover((h) => Math.max(h - 1, 0)); }
                if (e.key === "Enter" && suggestions[searchHover]) { e.preventDefault(); handleTickerClick(suggestions[searchHover].ticker); }
                if (e.key === "Escape") setSearchOpen(false);
              }}
              placeholder="Search company — name or ticker…"
              style={{
                width: "100%", boxSizing: "border-box", padding: "6px 28px 6px 28px",
                borderRadius: 7, fontSize: 12, fontFamily: FONT_SECONDARY, outline: "none",
                border: search ? "1px solid rgba(32,68,220,0.45)" : "1px solid rgba(32,68,220,0.30)",
                background: "#FFFFFF", color: "#0D0D38",
              }}
            />
            {search && (
              <button
                onClick={() => { setSearch(""); setSearchOpen(false); }}
                title="Clear search"
                style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", display: "flex", border: "none", background: "transparent", color: "rgba(13,13,56,0.45)", cursor: "pointer", padding: 2 }}
              >
                <X size={13} />
              </button>
            )}

            {searchOpen && suggestions.length > 0 && (
              <div style={{
                position: "absolute", top: "calc(100% + 4px)", left: 0, minWidth: "100%", width: 340, zIndex: 50,
                background: "#FFFFFF", borderRadius: 10, overflow: "hidden",
                border: "1px solid rgba(13,13,56,0.10)", boxShadow: "0 12px 32px rgba(13,13,56,0.16)",
              }}>
                {suggestions.map((r, i) => (
                  <button
                    key={r.ticker}
                    onClick={() => handleTickerClick(r.ticker)}
                    onMouseEnter={() => setSearchHover(i)}
                    title="Open the full model"
                    style={{
                      display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left",
                      padding: "7px 12px", border: "none", borderBottom: "1px solid rgba(13,13,56,0.05)",
                      background: i === searchHover ? "rgba(32,68,220,0.06)" : "transparent", cursor: "pointer",
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#0D0D38", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {nameOf(r.ticker) || shortTicker(r.ticker)}
                      </span>
                      <span style={{ display: "block", fontSize: 10, color: "rgba(13,13,56,0.62)", fontFamily: FONT_SECONDARY }}>
                        {shortTicker(r.ticker)}{r.analyst ? ` · ${r.analyst}` : ""}
                      </span>
                    </span>
                    {r.recc && (
                      <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 800, letterSpacing: "0.04em", color: "#2044DC" }}>
                        {r.recc.toUpperCase()}
                      </span>
                    )}
                    <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: "#2044DC" }}>Model →</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* País */}
          <select value={countryFilter} onChange={(e) => setCountryFilter(e.target.value)} style={selStyle(!!countryFilter)}>
            <option value="">All Countries</option>
            {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
          </select>

          {/* Industria */}
          <select value={industryFilter} onChange={(e) => setIndustryFilter(e.target.value)} style={selStyle(!!industryFilter)}>
            <option value="">All Industries</option>
            {industries.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>

          {/* Analyst */}
          <select value={analystFilter} onChange={(e) => setAnalystFilter(e.target.value)} style={selStyle(!!analystFilter)}>
            <option value="">All Analysts</option>
            {analysts.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>

          {/* Consensus block toggle — oculto por defecto */}
          <button
            onClick={toggleConsensus}
            className="hide-phone"
            title={showConsensus ? "Hide the Bloomberg consensus columns" : "Show the Bloomberg consensus columns"}
            style={{
              display: "inline-flex", alignItems: "center", gap: 5,
              padding: "6px 12px", borderRadius: 7, fontSize: 12, fontFamily: FONT_SECONDARY, fontWeight: 600,
              border: showConsensus ? "1px solid rgba(32,68,220,0.30)" : "1px solid rgba(13,13,56,0.12)",
              background: showConsensus ? "rgba(32,68,220,0.07)" : "#F5F7FD",
              color: showConsensus ? "#001EAF" : "rgba(13,13,56,0.62)",
              cursor: "pointer", outline: "none", whiteSpace: "nowrap", transition: "all 0.12s",
            }}
          >
            {showConsensus ? <EyeOff size={12} /> : <Eye size={12} />}
            {showConsensus ? "Hide Consensus" : "Show Consensus"}
          </button>

          {/* Admin: las ocultas se ven atenuadas; este toggle las saca también de su vista. */}
          {isAdmin && hiddenCount > 0 && (
            <button
              onClick={() => setShowHidden((v) => !v)}
              title="Hidden companies are never sent to non-admin users"
              style={{
                display: "inline-flex", alignItems: "center", gap: 5,
                padding: "6px 12px", borderRadius: 7, fontSize: 12, fontFamily: FONT_SECONDARY, fontWeight: 600,
                border: `1px solid ${PATRIA.orange}66`,
                background: showHidden ? "rgba(255,107,6,0.08)" : "#F5F7FD",
                color: showHidden ? PATRIA.orange : "rgba(13,13,56,0.62)",
                cursor: "pointer", outline: "none", whiteSpace: "nowrap",
              }}
            >
              <EyeOff size={12} />
              {showHidden ? `Showing ${hiddenCount} hidden` : `${hiddenCount} hidden (not shown)`}
            </button>
          )}

          {(q || analystFilter || countryFilter || industryFilter) && (
            <span style={{ fontSize: 11, color: "rgba(13,13,56,0.62)", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>
              {filtered.length} of {rows.length}
            </span>
          )}
        </div>

        {/* Download: Excel y PDF con la misma hoja */}
        <ExportButtons
          style={{ marginLeft: "auto" }}
          sheets={() => [buildSheet()]}
          filename="latam_estimates_consensus"
          count={filtered.length}
          pdf={{
            title:    "Analyst Estimates vs Consensus",
            subtitle: pricesAsOf ? `Prices as of ${fmtDate(pricesAsOf)} · ${filtered.length} companies` : `${filtered.length} companies`,
          }}
        />
      </div>

      {/* Prices as of — último día de precios (px_last) usado para el Upside Live, igual para todos.
          A la derecha, la leyenda de la columna Update As Of (sólo si hay algo que marcar). */}
      {pricesAsOf && (
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", marginBottom: 12 }}>
          <span style={{
            display: "inline-flex", alignItems: "center", gap: 8,
            padding: "7px 14px", borderRadius: 9,
            background: "rgba(32,68,220,0.07)",
            border: "1px solid rgba(32,68,220,0.22)",
          }}>
            <CalendarDays size={15} style={{ color: "#2044DC", flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: "rgba(13,13,56,0.62)", fontWeight: 600, letterSpacing: "0.01em" }}>
              Prices as of
            </span>
            <span style={{ fontSize: 14, color: "#2044DC", fontWeight: 800, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", letterSpacing: "0.02em" }}>
              {fmtDate(pricesAsOf)}
            </span>
          </span>
          <UpdateLegend stale={filtered.filter((r) => isStale(r.updateDate)).length}
            withNote={filtered.filter((r) => r.updateNote).length} />
        </div>
      )}

      {/* ── Table ── */}
      {isPhone && (
        <div className="tab-rail" style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          {PHONE_VIEWS.map(([k, label]) => {
            const on = phoneView === k;
            return (
              <button key={k} onClick={() => setPhoneView(k)} className="keep-dense"
                style={{ padding: "6px 14px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", border: `1px solid ${on ? PATRIA.kingBlue : "rgba(13,13,56,0.14)"}`, background: on ? PATRIA.kingBlue : "#fff", color: on ? "#fff" : "rgba(13,13,56,0.62)" }}>
                {label}
              </button>
            );
          })}
        </div>
      )}
      {/* Encabezado fijo al bajar: el contenedor tiene scroll propio (alto máximo = la
          pantalla), porque con overflow-x el sticky no puede pegarse al scroll de la página.
          Las 3 filas del encabezado van juntas en un <thead> sticky. */}
      <div style={{
        overflow: "auto", maxHeight: isPhone ? "calc(100dvh - 140px)" : "calc(100dvh - 110px)",
        borderRadius: 10, border: `1px solid ${C.BDR}`, boxShadow: "0 1px 6px rgba(13,13,56,0.07)",
      }}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: isPhone ? 0 : showConsensus ? 1350 : 1130, tableLayout: "auto" }}>
          <thead style={{ position: "sticky", top: 0, zIndex: 40, boxShadow: "0 2px 4px rgba(13,13,56,0.12)" }}>
            {/* ── Row 1: section headers ── */}
            <tr>
              <Th level={0} rowSpan={3} sticky stickyLeft={0} sortKey="ticker" {...thProps}>
                Company
              </Th>
              {fixedOn("date") && <Th level={0} rowSpan={3} sortKey="updateDate" {...thProps}>Update As Of</Th>}
              {fixedOn("analyst") && <Th level={0} rowSpan={3}>Analyst</Th>}
              {fixedOn("rec") && <Th level={0} rowSpan={3} sortKey="recc" {...thProps}>Rec</Th>}
              {/* Target price del header del modelo (empresa o banco), en la moneda del analista */}
              {fixedOn("tp") && <Th level={0} rowSpan={3} sortKey="tp" {...thProps}>TP</Th>}
              {fixedOn("upModel") && <Th level={0} rowSpan={3} sortKey="upsideModel" {...thProps}>Upside @Model</Th>}
              {fixedOn("up") && <Th level={0} rowSpan={3} sortKey="upside" {...thProps}>{isPhone ? "Upside" : "Upside Live"}</Th>}
              {/* Moneda y unidad del modelo (header del analista), como en "Reported CCY" del deep-dive */}
              {fixedOn("ccy") && <Th level={0} rowSpan={3} sortKey="currency" {...thProps}>CCY (FFSS)</Th>}
              {fixedOn("ccy") && <Th level={0} rowSpan={3} sortKey="unit" {...thProps}>Unit</Th>}

              {sections.map((s) => (
                <th
                  key={s.label}
                  colSpan={4}
                  style={{
                    background:    s.bg,
                    color:         "#FFFFFF",
                    textAlign:     "center",
                    padding:       "8px 10px",
                    fontWeight:    700,
                    fontSize:      11,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    borderRight:   "2px solid rgba(255,255,255,0.30)",
                    borderBottom:  `1px solid ${C.BDR}`,
                  }}
                >
                  {s.label}
                </th>
              ))}
            </tr>

            {/* ── Row 2: métricas por sección (EBITDA / NI · EV/EBITDA / P/E) ── */}
            <tr>
              {sections.map((s) =>
                s.metrics.map((m) => (
                  <th
                    key={`${s.label}_${m}`}
                    colSpan={2}
                    style={{
                      background:    C.SUB_BG,
                      color:         C.SUB_TXT,
                      textAlign:     "center",
                      padding:       "5px 8px",
                      fontWeight:    700,
                      fontSize:      10,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      borderRight:   `1px solid ${C.BDR}`,
                      borderBottom:  `1px solid ${C.BDR}`,
                      whiteSpace:    "nowrap",
                    }}
                  >
                    {m}
                  </th>
                ))
              )}
            </tr>

            {/* ── Row 3: year labels — TODAS las columnas son ordenables ── */}
            <tr>
              {dataCols.map((colKey, i) => {
                const isSorted = sortBy === colKey;
                return (
                  <th
                    key={colKey}
                    onClick={() => handleSort(colKey)}
                    style={{
                      background:   "#F5F7FD",
                      color:        isSorted ? "#001EAF" : "#0D0D38",
                      textAlign:    "center",
                      padding:      "4px 8px",
                      fontWeight:   isSorted ? 700 : 600,
                      fontSize:     10,
                      borderRight:  `1px solid ${C.BDR}`,
                      borderBottom: `1px solid ${C.BDR}`,
                      whiteSpace:   "nowrap",
                      fontFamily:   FONT_SECONDARY,
                      cursor:       "pointer",
                      userSelect:   "none",
                    }}
                  >
                    {i % 2 === 0 ? y1 : y2}
                    <span style={{ marginLeft: 3, fontSize: 8, opacity: isSorted ? 1 : 0.35 }}>
                      {isSorted ? (sortDir === "desc" ? "▼" : "▲") : "↕"}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {filtered.map((row: ConsensusCheckRow, idx: number) => {
              const upside  = fmtUpside(row.upside);
              const upsideM = fmtUpside(row.upsideModel);
              const rowBg   = idx % 2 === 0 ? "#FFFFFF" : C.ROW_ALT;
              return (
                <tr
                  key={row.ticker}
                  style={{ background: rowBg, opacity: row.hidden ? 0.5 : 1 }}
                  onMouseEnter={(e) => {
                    const tr = e.currentTarget as HTMLTableRowElement;
                    tr.style.background = C.ROW_HOV;
                    (tr.cells[0] as HTMLElement).style.background = C.ROW_HOV;
                  }}
                  onMouseLeave={(e) => {
                    const tr = e.currentTarget as HTMLTableRowElement;
                    tr.style.background = rowBg;
                    (tr.cells[0] as HTMLElement).style.background = rowBg;
                  }}
                >
                  {/* Company */}
                  <td style={{
                    padding:     "6px 12px",
                    fontSize:    12,
                    fontWeight:  700,
                    color:       "#2044DC",
                    fontFamily:  FONT_SECONDARY,
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                    position:    "sticky",
                    left:        0,
                    background:  rowBg,
                    zIndex:      10,
                  }}>
                    <span
                      onClick={() => handleTickerClick(row.ticker)}
                      title={nameOf(row.ticker) || undefined}
                      style={{ cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "#001EAF"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = ""; }}
                    >
                      {shortTicker(row.ticker)}
                    </span>
                    {row.hidden && (
                      <span
                        title="Hidden from non-admin users"
                        style={{ marginLeft: 6, fontSize: 8.5, fontWeight: 800, letterSpacing: "0.05em", color: PATRIA.orange, background: "rgba(255,107,6,0.10)", border: `1px solid ${PATRIA.orange}55`, borderRadius: 3, padding: "1px 4px", textDecoration: "none" }}
                      >
                        HIDDEN
                      </span>
                    )}
                    {isAdmin && (
                      <button
                        onClick={() => toggleHidden(row)}
                        disabled={togglingHide === row.ticker}
                        title={row.hidden ? "Show to everyone" : "Hide from non-admin users"}
                        style={{
                          marginLeft: 6, verticalAlign: "middle",
                          display: "inline-flex", alignItems: "center", justifyContent: "center",
                          width: 20, height: 20, borderRadius: 4, padding: 0,
                          border: `1px solid ${row.hidden ? `${PATRIA.orange}66` : "rgba(13,13,56,0.12)"}`,
                          background: "#fff",
                          color: row.hidden ? PATRIA.orange : "rgba(13,13,56,0.45)",
                          cursor: togglingHide === row.ticker ? "default" : "pointer",
                        }}
                      >
                        {row.hidden ? <Eye size={11} /> : <EyeOff size={11} />}
                      </button>
                    )}
                    {isPhone && (
                      <div style={{ fontSize: 9.5, fontWeight: 400, color: "rgba(13,13,56,0.45)", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                        <ModelUpdateCell compact ticker={shortTicker(row.ticker)} updateDate={row.updateDate} note={row.updateNote}
                          dateText={fmtDate(row.updateDate)} onOpenModel={() => handleTickerClick(row.ticker)} />
                        {row.analyst ? <span>· {row.analyst}</span> : null}
                      </div>
                    )}
                  </td>

                  {/* Update As Of */}
                  {fixedOn("date") && <td style={{
                    padding:     "6px 10px",
                    fontSize:    11,
                    color:       "rgba(13,13,56,0.62)",
                    fontFamily:  FONT_SECONDARY,
                    fontVariantNumeric: "tabular-nums",
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                    // Desactualizado (> 3 meses): la celda completa teñida, no sólo la fecha.
                    background:  isStale(row.updateDate) ? STALE_STYLE.cellBg : undefined,
                  }}>
                    <ModelUpdateCell ticker={shortTicker(row.ticker)} updateDate={row.updateDate} note={row.updateNote}
                      dateText={fmtDate(row.updateDate)} onOpenModel={() => handleTickerClick(row.ticker)} />
                  </td>}

                  {/* Analyst */}
                  {fixedOn("analyst") && <td style={{
                    padding:      "6px 10px",
                    fontSize:     11,
                    color:        "rgba(13,13,56,0.62)",
                    fontFamily:   FONT_SECONDARY,
                    borderRight:  `1px solid ${C.BDR}`,
                    whiteSpace:   "nowrap",
                    maxWidth:     100,
                    overflow:     "hidden",
                    textOverflow: "ellipsis",
                  }}>
                    {row.analyst ?? "—"}
                  </td>}

                  {/* Rec */}
                  {fixedOn("rec") && <td style={{
                    padding:     "6px 10px",
                    textAlign:   "center",
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                  }}>
                    <ReccBadge recc={row.recc} />
                  </td>}

                  {/* TP del modelo */}
                  {fixedOn("tp") && <td style={{
                    padding:     "6px 10px",
                    fontSize:    12,
                    fontFamily:  FONT_SECONDARY,
                    fontVariantNumeric: "tabular-nums",
                    textAlign:   "right",
                    fontWeight:  row.tp != null ? 700 : 400,
                    color:       row.tp != null ? "#0D0D38" : C.NIL_TXT,
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                  }}>
                    {fmtTp(row.tp)}
                  </td>}

                  {/* Upside @Model (analyst, al hacer el modelo) */}
                  {fixedOn("upModel") && <td style={{
                    padding:     "6px 10px",
                    fontSize:    12,
                    fontFamily:  FONT_SECONDARY,
                    textAlign:   "center",
                    fontWeight:  row.upsideModel != null ? 700 : 400,
                    color:       upsideM.color,
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                  }}>
                    {upsideM.text}
                  </td>}

                  {/* Upside Live (vs precio actual) */}
                  {fixedOn("up") && <td style={{
                    padding:     "6px 10px",
                    fontSize:    12,
                    fontFamily:  FONT_SECONDARY,
                    textAlign:   "center",
                    fontWeight:  row.upside != null ? 700 : 400,
                    color:       upside.color,
                    borderRight: `1px solid ${C.BDR}`,
                    whiteSpace:  "nowrap",
                  }}>
                    {upside.text}
                  </td>}

                  {/* CCY / Unit del modelo */}
                  {fixedOn("ccy") && [row.currency, row.unit].map((v, i) => (
                    <td key={i} style={{
                      padding:     "6px 10px",
                      fontSize:    11,
                      fontWeight:  v ? 600 : 400,
                      textAlign:   "center",
                      color:       v ? "#0D0D38" : C.NIL_TXT,
                      fontFamily:  FONT_SECONDARY,
                      borderRight: `1px solid ${C.BDR}`,
                      whiteSpace:  "nowrap",
                    }}>
                      {v?.trim() || "—"}
                    </td>
                  ))}

                  {/* Moneda: EBITDA, NI */}
                  {showGroup("moneda") && (
                    <>
                      <NumCell v={row.moneda.ebitda1FY} />
                      <NumCell v={row.moneda.ebitda2FY} />
                      <NumCell v={row.moneda.ni1FY}     />
                      <NumCell v={row.moneda.ni2FY}     />
                    </>
                  )}

                  {/* Consensus: EBITDA, NI — oculto por defecto (toggle en la toolbar) */}
                  {showGroup("consensus") && (
                    <>
                      <ConNumCell v={row.consensus.ebitda1FY} />
                      <ConNumCell v={row.consensus.ebitda2FY} />
                      <ConNumCell v={row.consensus.ni1FY}     />
                      <ConNumCell v={row.consensus.ni2FY}     />
                    </>
                  )}

                  {/* Var % vs Consensus */}
                  {showGroup("var") && (
                    <>
                      <VarCell moneda={row.moneda.ebitda1FY} consensus={row.consensus.ebitda1FY} />
                      <VarCell moneda={row.moneda.ebitda2FY} consensus={row.consensus.ebitda2FY} />
                      <VarCell moneda={row.moneda.ni1FY}     consensus={row.consensus.ni1FY}     />
                      <VarCell moneda={row.moneda.ni2FY}     consensus={row.consensus.ni2FY}     />
                    </>
                  )}

                  {/* Moneda Multiples: EV/EBITDA, P/E (mismo cálculo que el deep-dive) */}
                  {showGroup("mult") && (
                    <>
                      <MultCell v={row.multiples.evEbitda1FY} />
                      <MultCell v={row.multiples.evEbitda2FY} />
                      <MultCell v={row.multiples.pe1FY}       />
                      <MultCell v={row.multiples.pe2FY}       />
                    </>
                  )}
                </tr>
              );
            })}

            {filtered.length === 0 && (
              <tr>
                <td colSpan={9 + dataCols.length} style={{ textAlign: "center", padding: 32, color: "rgba(13,13,56,0.45)", fontSize: 13 }}>
                  No model data available.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
