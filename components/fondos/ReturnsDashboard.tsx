"use client";

import { PATRIA, FONT_SECONDARY } from "@/lib/patriaTheme";

import { useEffect, useState, useMemo } from "react";
import { usePhone } from "@/lib/useBreakpoint";
import ExportButtons from "@/components/ExportButtons";
import type { SheetDef } from "@/lib/exportExcel";
import {
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";

interface RentabilidadRow {
  fund: string;
  manager: string;
  group: string;
  currency: string;
  nav: number | null;
  mtd: number | null;
  ytd: number | null;
  oneYear: number | null;
  twoYears: number | null;
  threeYears: number | null;
  fiveYears: number | null;
  tenYears: number | null;
  aum: number | null;
  sharpe: number | null;
  mgmtFee: number | null;
  si1Cum: number | null;
  si1Ann: number | null;
  si2Ann: number | null;
  sigma: number | null;
  alpha: number | null;
  beta: number | null;
  isMoneda: boolean;
}

type NRow = RentabilidadRow & { displayGroup: string };

interface ApiResponse {
  reportDate: string;
  rows: RentabilidadRow[];
  timeseries?: TimeseriesPoint[];
  fundMeta?: Record<string, FundMeta>;
}

interface FundMeta {
  group: string;
  isMoneda: boolean;
}

interface TimeseriesPoint {
  date: string;
  [fund: string]: string | number | null;
}

interface Props {
  /** Query string de /api/rentabilidades: "familia=Chilean%20Equities%20SC". */
  query: string;
  fundDisplayName: string;
  fundKey?: string;
  /** "extended" agrega NAV, sigma, alpha y beta (Brasil). */
  columns?: "standard" | "extended";
}

// Lines to show in the chart per fund (others hidden to reduce noise)
const CHART_LINES: Record<string, string[]> = {
  Pionero: ["Pionero A", "MSCI Chile SC Net","Compass SC Chile - I","Siglo XXI","LarrainVial SC Chile", "Toesca SC Chile" ],
  Moneda_Renta_Variable: ["MRV A", "IPSA", "FM LarrainVial Enfoque", "Falcom Tactical Chilean Equities" ],
  Orange: ["FTSE Chile All Cap TR Gross Orange", "Orange"],
  "Moneda_Latin_America_Equities_(LX)": ["MLE I (LX)", "iShares Latam 40 ETF", "DWS Invest Latam Equities", "BCI SICAV Latam Equity Fund","MSCI Latam 10/40 Net" ],
  "Moneda_Latin_America_Small_Cap_(LX)": ["MSC I (LX)", "LarrainVial Small & Mid Cap (LX)", "Zurich AM SICAV SC Latam I", "MSCI EM Latam SC Net"],
  Glory: ["Glory", "MSCI TR Latam Gross"],
  Mercer: ["Mercer", "Moneda All Caps A", "MSCI EM Latam IMI"],
};

// Índices (líneas naranjas) a graficar por fondo; sin entrada se grafican todos.
// No afecta la tabla, sólo el gráfico y las opciones de benchmark del modo alfa.
const CHART_INDICES: Record<string, string[]> = {
  Patria_Long_Biased_Master_FIM: ["Ibovespa Index"],
  // Bovespa Small Cap sigue en la tabla de LO, pero fuera del gráfico y del alfa.
  Patria_LO_Master_FIA: ["Ibovespa Index"],
};

// Benchmark por defecto del modo alfa. Sin entrada se usa el primer índice del gráfico.
const DEFAULT_BENCHMARK: Record<string, string> = {
  Patria_Long_Biased_Master_FIM: "Ibovespa Index",
  Patria_LO_Master_FIA: "Ibovespa Index",
};

type SortableKey =
  | "fund"
  | "manager"
  | "nav"
  | "aum"
  | "mtd"
  | "ytd"
  | "oneYear"
  | "twoYears"
  | "threeYears"
  | "fiveYears"
  | "tenYears"
  | "si1Cum"
  | "si1Ann"
  | "si2Ann"
  | "sigma"
  | "sharpe"
  | "alpha"
  | "beta"
  | "mgmtFee";

interface SortConfig {
  key: SortableKey;
  direction: "asc" | "desc";
}

// ── Formatters ────────────────────────────────────────────────────────────────

function fmtPct(v: number | null, decimals = 1): string {
  if (v === null) return "—";
  return (v * 100).toFixed(decimals) + "%";
}

function fmtAum(v: number | null): string {
  if (v === null) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function fmtSharpe(v: number | null): string {
  if (v === null) return "—";
  return v.toFixed(2);
}

function fmtNav(v: number | null): string {
  if (v === null) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

function fmtFee(v: number | null): string {
  if (v === null) return "—";
  return (v * 100).toFixed(2) + "%";
}

function pctColor(v: number | null): string {
  if (v === null) return "rgba(13,13,56,0.28)";
  if (v > 0) return "#001EAF";
  if (v < 0) return "#F8485E";
  return "rgba(13,13,56,0.62)";
}

// Los grupos son la SUBFAMILIA del Excel tal cual ("Moneda Funds", "Peer Group (…)",
// "Indices", "Currencies"); la tabla los ordena Moneda → pares → índices → monedas.

// ── Column definitions ────────────────────────────────────────────────────────

interface ColDef {
  label: string;
  textValue: (r: NRow) => string;
  color: (r: NRow) => string;
  right: boolean;
  mono: boolean;
  sortKey?: SortableKey;
  /** Valor para el Excel: número crudo (los % ya multiplicados por 100). */
  exportValue: (r: NRow) => string | number | null;
  /** true = el Excel lleva "(%)" en el encabezado. */
  isPct?: boolean;
}

/** Decimal → puntos porcentuales para el Excel (0.0523 → 5.23), sin ruido de float. */
function toPctPts(v: number | null): number | null {
  return v === null ? null : Math.round(v * 1e6) / 1e4;
}

function pctColDef(
  label: string,
  getValue: (r: NRow) => number | null,
  sortKey: SortableKey
): ColDef {
  return {
    label,
    textValue: (r) => fmtPct(getValue(r)),
    color: (r) => pctColor(getValue(r)),
    right: true,
    mono: true,
    sortKey,
    exportValue: (r) => toPctPts(getValue(r)),
    isPct: true,
  };
}

/** Columna numérica neutra (sin color por signo): AUM, NAV, Sharpe, Beta, Fee. */
function plainColDef(
  label: string,
  getValue: (r: NRow) => number | null,
  fmt: (v: number | null) => string,
  sortKey: SortableKey,
  isPct = false
): ColDef {
  return {
    label,
    textValue: (r) => fmt(getValue(r)),
    color: (r) => (getValue(r) === null ? "rgba(13,13,56,0.28)" : "rgba(13,13,56,0.62)"),
    right: true,
    mono: true,
    sortKey,
    exportValue: (r) => (isPct ? toPctPts(getValue(r)) : getValue(r)),
    isPct,
  };
}

const MANAGER_COL: ColDef = {
  label: "MANAGER",
  exportValue: (r) => r.manager || null,
  textValue: (r) => r.manager || "—",
  color: (r) => (r.manager ? "rgba(13,13,56,0.62)" : "rgba(13,13,56,0.28)"),
  right: false,
  mono: false,
  sortKey: "manager",
};

const PERIOD_COLS: ColDef[] = [
  pctColDef("MTD", (r) => r.mtd, "mtd"),
  pctColDef("YTD", (r) => r.ytd, "ytd"),
  pctColDef("1 YEAR", (r) => r.oneYear, "oneYear"),
  pctColDef("2 YEARS", (r) => r.twoYears, "twoYears"),
  pctColDef("3 YEARS", (r) => r.threeYears, "threeYears"),
  pctColDef("5 YEARS", (r) => r.fiveYears, "fiveYears"),
  pctColDef("10 YEARS", (r) => r.tenYears, "tenYears"),
];

// Since inception del Excel: SI1 acumulado y anualizado, SI2 anualizado (segundo inicio
// de referencia de la familia, p.ej. Orange en Chilean Equities LC). Las columnas que
// vienen vacías en toda la tabla se ocultan (Brasil no trae SI2).
const SINCE_INCEP_COLS: ColDef[] = [
  pctColDef("CUM. S. INCEP.", (r) => r.si1Cum, "si1Cum"),
  pctColDef("ANN. S. INCEP.", (r) => r.si1Ann, "si1Ann"),
  pctColDef("ANN. S. INCEP. 2", (r) => r.si2Ann, "si2Ann"),
];

const AUM_COL = plainColDef("AUM ($MM)", (r) => r.aum, fmtAum, "aum");
const SHARPE_COL = plainColDef("SHARPE", (r) => r.sharpe, fmtSharpe, "sharpe");
const FEE_COL = plainColDef("MGMT FEE", (r) => r.mgmtFee, fmtFee, "mgmtFee", true);

const STANDARD_COLS: ColDef[] = [
  MANAGER_COL,
  AUM_COL,
  ...PERIOD_COLS,
  ...SINCE_INCEP_COLS,
  SHARPE_COL,
  FEE_COL,
];

const EXTENDED_COLS: ColDef[] = [
  MANAGER_COL,
  plainColDef("NAV", (r) => r.nav, fmtNav, "nav"),
  AUM_COL,
  ...PERIOD_COLS,
  ...SINCE_INCEP_COLS,
  plainColDef("SIGMA", (r) => r.sigma, (v) => fmtPct(v), "sigma", true),
  SHARPE_COL,
  pctColDef("ALPHA", (r) => r.alpha, "alpha"),
  plainColDef("BETA", (r) => r.beta, fmtSharpe, "beta"),
  FEE_COL,
];

// Teléfono: las 9–14 columnas van de a un bloque, elegido con chips. Las columnas se
// eligen por etiqueta, así sirven igual para el set estándar y el extendido (Brasil).
const PHONE_SETS = [
  { id: "ret",  label: "Retornos",    cols: ["MTD", "YTD", "1 YEAR", "3 YEARS"] },
  { id: "long", label: "Largo plazo", cols: ["5 YEARS", "10 YEARS", "CUM. S. INCEP.", "ANN. S. INCEP."] },
  { id: "fund", label: "Fondo",       cols: ["AUM ($MM)", "SHARPE", "MGMT FEE"] },
] as const;
type PhoneSet = (typeof PHONE_SETS)[number]["id"];
const PHONE_LABEL: Record<string, string> = {
  "1 YEAR": "1Y", "2 YEARS": "2Y", "3 YEARS": "3Y", "5 YEARS": "5Y", "10 YEARS": "10Y",
  "CUM. S. INCEP.": "S.I. CUM", "ANN. S. INCEP.": "S.I. ANN", "ANN. S. INCEP. 2": "S.I.2 ANN",
  "AUM ($MM)": "AUM $MM", "MGMT FEE": "FEE",
};

// ── Chart helpers ─────────────────────────────────────────────────────────────

function fmtShortDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return date.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}

// Jerarquía de series: los fondos Moneda son la serie protagonista (dark-blue,
// trazo grueso) y el resto se atenúa con alphas de la misma base corporativa.
function seriesStyle(meta?: FundMeta): { stroke: string; width: number; dash?: string } {
  if (!meta) return { stroke: "rgba(13,13,56,0.28)", width: 1.5 };
  if (meta.group === "Moneda") return { stroke: PATRIA.darkBlue, width: 3 };
  if (meta.group === "Indices") return { stroke: PATRIA.orange, width: 1.5 };
  if (meta.group.startsWith("Peer")) return { stroke: "rgba(13,13,56,0.28)", width: 1.5, dash: "5 5" };
  return { stroke: "rgba(13,13,56,0.28)", width: 1.5 };
}

// ── Chart tooltip (sorted desc by value) ──────────────────────────────────────

function ChartTooltip({
  active,
  payload,
  label,
  signed = false,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string; value?: number | null; color?: string }>;
  label?: string;
  /** Alfa: muestra el signo (+1.2% / -0.8%) para leer de un vistazo quién le gana al benchmark. */
  signed?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const visible = payload.filter(
    (p): p is { dataKey: string; value: number; color?: string } =>
      typeof p.dataKey === "string" && typeof p.value === "number"
  );
  if (visible.length === 0) return null;

  // Sort descending by value (safe null fallback)
  const sorted = [...visible].sort((a, b) => (b.value ?? -999) - (a.value ?? -999));

  return (
    <div
      style={{
        background: "#fff",
        border: "1px solid rgba(13,13,56,0.10)",
        borderRadius: 8,
        padding: "8px 12px",
        fontSize: 12,
        boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
      }}
    >
      <div style={{ fontWeight: 700, color: "#0D0D38", marginBottom: 6 }}>
        {label ? fmtShortDate(label) : ""}
      </div>
      <div style={{ display: "grid", gap: 4 }}>
        {sorted.map((p) => (
          <div key={p.dataKey} style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
            <span style={{ color: p.color ?? "rgba(13,13,56,0.62)", fontSize: 11 }}>{p.dataKey}</span>
            <span style={{ fontWeight: 600, color: pctColor(p.value) }}>
              {signed && p.value > 0 ? "+" : ""}{fmtPct(p.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Sort comparator ───────────────────────────────────────────────────────────

function compareRows(a: NRow, b: NRow, cfg: SortConfig): number {
  const av = a[cfg.key];
  const bv = b[cfg.key];
  if (av === null || av === undefined) return 1;
  if (bv === null || bv === undefined) return -1;
  if (typeof av === "string" && typeof bv === "string") {
    const cmp = av.localeCompare(bv);
    return cfg.direction === "asc" ? cmp : -cmp;
  }
  const an = av as number;
  const bn = bv as number;
  return cfg.direction === "asc" ? an - bn : bn - an;
}

// ── Main component ────────────────────────────────────────────────────────────

export default function ReturnsDashboard({ query, fundDisplayName, fundKey, columns = "standard" }: Props) {
  const isPhone = usePhone();
  const [phoneSet, setPhoneSet] = useState<PhoneSet>("ret");
  const phoneCols: readonly string[] = PHONE_SETS.find((x) => x.id === phoneSet)!.cols;
  const colLabel = (c: ColDef) => (isPhone ? PHONE_LABEL[c.label] ?? c.label : c.label);

  const [rows, setRows] = useState<RentabilidadRow[]>([]);
  const [timeseries, setTimeseries] = useState<TimeseriesPoint[]>([]);
  const [fundMeta, setFundMeta] = useState<Record<string, FundMeta>>({});
  const [reportDate, setReportDate] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Filter & sort state ──────────────────────────────────────────────────────
  const [searchTerm, setSearchTerm] = useState("");
  const [groupFilter, setGroupFilter] = useState("All");
  const [sortConfig, setSortConfig] = useState<SortConfig | null>(null);

  // ── Chart mode: retornos YTD o alfa (fondo − benchmark) ─────────────────────
  const [chartMode, setChartMode] = useState<"returns" | "alpha">("returns");
  const [benchmark, setBenchmark] = useState("");   // "" = el índice por defecto

  useEffect(() => {
    setLoading(true);
    setError(null);
    // Reset filters when fund changes
    setSearchTerm("");
    setGroupFilter("All");
    setSortConfig(null);
    setChartMode("returns");
    setBenchmark("");
    fetch(`/api/rentabilidades?${query}`)
      .then((r) => r.json())
      .then((d: ApiResponse) => {
        setRows(d.rows ?? []);
        setTimeseries(d.timeseries ?? []);
        setFundMeta(d.fundMeta ?? {});
        setReportDate(d.reportDate ?? "");
        setLoading(false);
      })
      .catch(() => {
        setError("Could not load returns data");
        setLoading(false);
      });
  }, [query]);

  // ── Derived data (memoized) — must be above early returns ────────────────────

  const MONEDA = "Moneda Funds";
  const INDICES = "Indices";
  const CURRENCIES = "Currencies";

  const normalized: NRow[] = useMemo(
    () => rows.map((r) => ({ ...r, displayGroup: r.group || "Other" })),
    [rows]
  );

  // Columnas: se ocultan las que vienen vacías en toda la familia (p.ej. SI2 en Brasil).
  const ALL_COLS = (columns === "extended" ? EXTENDED_COLS : STANDARD_COLS).filter(
    (c) => c === MANAGER_COL || normalized.some((r) => c.textValue(r) !== "—")
  );
  const TABLE_COLS = isPhone ? ALL_COLS.filter((c) => phoneCols.includes(c.label)) : ALL_COLS;
  const TOTAL_COLS = 1 + TABLE_COLS.length;

  // Orden estable de grupos: Moneda → pares (orden del Excel) → índices → monedas.
  const orderedGroups = useMemo<string[]>(() => {
    const result: string[] = [];
    if (normalized.some((r) => r.displayGroup === MONEDA)) result.push(MONEDA);
    for (const r of normalized) {
      const g = r.displayGroup;
      if (!result.includes(g) && g !== MONEDA && g !== INDICES && g !== CURRENCIES) result.push(g);
    }
    if (normalized.some((r) => r.displayGroup === INDICES)) result.push(INDICES);
    if (normalized.some((r) => r.displayGroup === CURRENCIES)) result.push(CURRENCIES);
    return result;
  }, [normalized]);

  // Filtered + sorted + regrouped map
  // Step A → filter, Step B → sort flat array, Step C → regroup preserving canonical order
  const processedGrouped = useMemo<Map<string, NRow[]>>(() => {
    // Step A: filter by search and category
    let filtered = normalized.filter((r) => {
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const matchName = r.fund.toLowerCase().includes(q);
        const matchMgr = (r.manager ?? "").toLowerCase().includes(q);
        if (!matchName && !matchMgr) return false;
      }
      if (groupFilter !== "All") {
        if (groupFilter === "Moneda") {
          if (r.displayGroup !== MONEDA) return false;
        } else if (groupFilter === "Indices") {
          if (r.displayGroup !== INDICES && r.displayGroup !== CURRENCIES) return false;
        } else if (groupFilter === "Peer Group") {
          if (!r.displayGroup.startsWith("Peer")) return false;
        }
      }
      return true;
    });

    // Step B: sort the entire flat array (nulls always last)
    if (sortConfig) {
      filtered = [...filtered].sort((a, b) => compareRows(a, b, sortConfig));
    }

    // Step C: regroup in canonical order (Moneda → Peers → Indices → Other)
    //         within each group, rows keep the relative order from Step B
    const result = new Map<string, NRow[]>();
    for (const g of orderedGroups) {
      const gRows = filtered.filter((r) => r.displayGroup === g);
      if (gRows.length > 0) result.set(g, gRows);
    }
    return result;
  }, [normalized, orderedGroups, searchTerm, groupFilter, sortConfig]);

  // ── Early returns (after all hooks) ──────────────────────────────────────────

  if (loading) {
    return (
      <div
        className="card mb-5"
        style={{ height: 120, display: "flex", alignItems: "center", justifyContent: "center" }}
      >
        <div
          className="w-6 h-6 rounded-full border-2 animate-spin"
          style={{ borderColor: "rgba(32,68,220,0.15)", borderTopColor: "#2044DC" }}
        />
      </div>
    );
  }

  if (error || rows.length === 0) return null;

  const visibleGroups = orderedGroups.filter((g) => (processedGrouped.get(g)?.length ?? 0) > 0);

  // ── Chart series ──────────────────────────────────────────────────────────────
  const allowedChartLines = fundKey ? CHART_LINES[fundKey] : undefined;
  const allowedIndices = fundKey ? CHART_INDICES[fundKey] : undefined;
  const lineFundNames = Object.keys(fundMeta).filter((f) => {
    if (allowedChartLines && !allowedChartLines.includes(f)) return false;
    if (allowedIndices && fundMeta[f]?.group === "Indices" && !allowedIndices.includes(f)) return false;
    return true;
  });
  const orderedLineFunds = lineFundNames.sort((a, b) => {
    const ma = fundMeta[a];
    const mb = fundMeta[b];
    const wa = ma?.group === "Moneda" ? 0 : ma?.group === "Indices" ? 1 : 2;
    const wb = mb?.group === "Moneda" ? 0 : mb?.group === "Indices" ? 1 : 2;
    if (wa !== wb) return wa - wb;
    return a.localeCompare(b);
  });

  // ── Alfa ──────────────────────────────────────────────────────────────────────
  // Alfa semanal = YTD del fondo − YTD del benchmark, ambos a la misma fecha. El
  // benchmark por defecto es el (primer) índice del gráfico; si el fondo no trae un
  // índice entre sus líneas, se puede elegir cualquiera de ellas.
  const indexLines = orderedLineFunds.filter((f) => fundMeta[f]?.group === "Indices");
  const benchmarkOptions = indexLines.length > 0 ? indexLines : orderedLineFunds;
  const preferredBenchmark = benchmark || (fundKey ? DEFAULT_BENCHMARK[fundKey] : "") || "";
  const activeBenchmark = benchmarkOptions.includes(preferredBenchmark)
    ? preferredBenchmark
    : (benchmarkOptions[0] ?? "");
  // Sólo fondos propios (Moneda / Other Moneda): los peers no se grafican en alfa.
  const alphaFunds = orderedLineFunds.filter((f) => {
    const g = fundMeta[f]?.group ?? "";
    return f !== activeBenchmark && g !== "Indices" && !g.startsWith("Peer");
  });
  const alphaSeries: TimeseriesPoint[] = timeseries.map((p) => {
    const b = p[activeBenchmark];
    const point: TimeseriesPoint = { date: p.date };
    for (const f of alphaFunds) {
      const v = p[f];
      point[f] = typeof v === "number" && typeof b === "number" ? v - b : null;
    }
    return point;
  });
  const canShowAlpha = !!activeBenchmark && alphaFunds.length > 0;
  const showAlpha = chartMode === "alpha" && canShowAlpha;
  const chartData  = showAlpha ? alphaSeries : timeseries;
  const chartLines = showAlpha ? alphaFunds  : orderedLineFunds;

  const currency = rows[0]?.currency ?? "";

  // ── Sort toggle handler ───────────────────────────────────────────────────────
  function handleSort(key: SortableKey) {
    setSortConfig((prev) => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === "desc" ? "asc" : "desc" };
      }
      return { key, direction: "desc" };
    });
  }

  // ── Excel: la tabla tal como se ve (filtros + orden, todas las columnas aunque
  // el teléfono muestre un bloque) y la serie del gráfico (YTD o alfa).
  function buildSheets(): SheetDef[] {
    const header = (c: ColDef) => (c.isPct ? `${c.label} (%)` : c.label);
    const tableRows: (string | number | null)[][] = [];
    for (const g of visibleGroups) {
      tableRows.push([`${g}___section`]);
      for (const r of processedGrouped.get(g) ?? []) {
        tableRows.push([r.fund, ...ALL_COLS.map((c) => c.exportValue(r))]);
      }
    }
    const sheets: SheetDef[] = [
      { name: "Returns", headers: ["FUND", ...ALL_COLS.map(header)], rows: tableRows },
    ];
    if (chartData.length > 0 && chartLines.length > 0) {
      sheets.push({
        name: showAlpha ? "YTD Alpha (%)" : "YTD Weekly (%)",
        headers: ["Date", ...chartLines.map((f) => (showAlpha ? `${f} − ${activeBenchmark}` : f))],
        rows: chartData.map((p) => [
          p.date,
          ...chartLines.map((f) => (typeof p[f] === "number" ? toPctPts(p[f] as number) : null)),
        ]),
      });
    }
    return sheets;
  }
  const exportFile = `returns_${fundDisplayName.replace(/\s+/g, "_")}_${reportDate || "latest"}`;

  function sortIndicator(key?: SortableKey) {
    if (!key || sortConfig?.key !== key) {
      return <span style={{ opacity: 0.25, marginLeft: 3, fontSize: 9 }}>⇅</span>;
    }
    return (
      <span style={{ color: "#2044DC", marginLeft: 3, fontSize: 9 }}>
        {sortConfig.direction === "desc" ? "↓" : "↑"}
      </span>
    );
  }

  return (
    <div className="card mb-5" style={{ overflow: "hidden", padding: 0 }}>

      {/* ── Header ────────────────────────────────────────────────────────────── */}
      <div
        style={{
          padding: "10px 18px",
          borderBottom: "1px solid rgba(13,13,56,0.07)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <span style={{ fontSize: 11, fontWeight: 600, color: "rgba(13,13,56,0.62)", letterSpacing: "0.08em" }}>
          RETURNS DASHBOARD — {fundDisplayName.toUpperCase()}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {currency && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 600,
                color: "rgba(13,13,56,0.45)",
                background: "rgba(13,13,56,0.04)",
                border: "1px solid rgba(13,13,56,0.08)",
                borderRadius: 4,
                padding: "2px 7px",
              }}
            >
              {currency}
            </span>
          )}
          {reportDate && (
            <span style={{ fontSize: 10, color: "rgba(13,13,56,0.62)", fontWeight: 500, letterSpacing: "0.04em" }}>as of {reportDate}</span>
          )}
          <ExportButtons sheets={buildSheets} filename={exportFile} excelOnly />
        </div>
      </div>

      {/* ── Weekly YTD Line Chart ───────────────────────────────────────────── */}
      {timeseries.length > 0 && orderedLineFunds.length > 0 && (
        <div style={{ borderBottom: "1px solid rgba(13,13,56,0.06)" }}>
          <div
            style={{
              padding: "8px 18px 4px",
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <span style={{ fontSize: 10, fontWeight: 600, color: "rgba(13,13,56,0.45)", letterSpacing: "0.06em" }}>
              {showAlpha
                ? `WEEKLY YTD ALPHA VS ${activeBenchmark.toUpperCase()} (FUND − BENCHMARK)`
                : "WEEKLY YTD EVOLUTION (CURRENT YEAR)"}
            </span>

            {canShowAlpha && (
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
                {showAlpha && benchmarkOptions.length > 1 && (
                  <select
                    value={activeBenchmark}
                    onChange={(e) => setBenchmark(e.target.value)}
                    title="Benchmark"
                    style={{
                      padding: "3px 6px", fontSize: 10.5, borderRadius: 5,
                      border: "1px solid rgba(13,13,56,0.12)", background: "#fff",
                      color: "#0D0D38", cursor: "pointer", outline: "none",
                    }}
                  >
                    {benchmarkOptions.map((b) => <option key={b} value={b}>vs {b}</option>)}
                  </select>
                )}
                <div style={{
                  display: "inline-flex", padding: 2, borderRadius: 7,
                  background: "rgba(13,13,56,0.04)", border: "1px solid rgba(13,13,56,0.08)",
                }}>
                  {([["returns", "Returns"], ["alpha", "Alpha"]] as const).map(([mode, label]) => {
                    const on = (mode === "alpha") === showAlpha;
                    return (
                      <button
                        key={mode}
                        onClick={() => setChartMode(mode)}
                        style={{
                          padding: "3px 11px", fontSize: 10.5, fontWeight: on ? 700 : 600,
                          borderRadius: 5, border: "none", cursor: "pointer",
                          background: on ? PATRIA.kingBlue : "transparent",
                          color: on ? "#fff" : "rgba(13,13,56,0.62)",
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div style={{ height: 300, padding: "0 8px 8px" }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 20, bottom: 8, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,13,56,0.10)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(v) => fmtShortDate(String(v))}
                  tick={{ fontSize: 12, fill: "rgba(13,13,56,0.45)" }}
                  minTickGap={15}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => fmtPct(typeof v === "number" ? v : null)}
                  tick={{ fontSize: 10, fill: "rgba(13,13,56,0.45)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ChartTooltip signed={showAlpha} />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {/* Alfa: la línea 0 es el benchmark; arriba le gana, abajo pierde. */}
                {showAlpha && <ReferenceLine y={0} stroke={PATRIA.orange} strokeWidth={1.5} strokeDasharray="4 3" />}
                {chartLines.map((fund) => {
                  const style = seriesStyle(fundMeta[fund]);
                  return (
                    <Line
                      key={fund}
                      type="monotone"
                      dataKey={fund}
                      dot={false}
                      connectNulls={true}
                      stroke={style.stroke}
                      strokeWidth={style.width}
                      strokeDasharray={style.dash}
                      isAnimationActive={false}
                    />
                  );
                })}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* ── Filter Toolbar ───────────────────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          padding: "8px 18px",
          borderBottom: "1px solid rgba(13,13,56,0.06)",
          background: "#F5F7FD",
        }}
      >
        {/* Search input */}
        <div style={{ position: "relative", flex: "1 1 200px", minWidth: 150, maxWidth: 260 }}>
          <span
            style={{
              position: "absolute",
              left: 8,
              top: "50%",
              transform: "translateY(-50%)",
              color: "rgba(13,13,56,0.45)",
              fontSize: 12,
              pointerEvents: "none",
            }}
          >
            ⌕
          </span>
          <input
            type="text"
            placeholder="Search fund or manager…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: "100%",
              paddingLeft: 24,
              paddingRight: 8,
              paddingTop: 5,
              paddingBottom: 5,
              fontSize: 11,
              border: "1px solid rgba(13,13,56,0.10)",
              borderRadius: 5,
              background: "#fff",
              color: "#0D0D38",
              outline: "none",
            }}
          />
        </div>

        {/* Category filter */}
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          style={{
            padding: "5px 8px",
            fontSize: 11,
            border: "1px solid rgba(13,13,56,0.10)",
            borderRadius: 5,
            background: "#fff",
            color: "#0D0D38",
            cursor: "pointer",
            outline: "none",
          }}
        >
          <option value="All">All Categories</option>
          <option value="Moneda">Moneda</option>
          <option value="Peer Group">Peer Group</option>
          <option value="Indices">Indices</option>
        </select>

        {/* Active sort badge */}
        {sortConfig && (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                fontSize: 10,
                color: "rgba(13,13,56,0.45)",
                background: "rgba(32,68,220,0.06)",
                border: "1px solid rgba(32,68,220,0.15)",
                borderRadius: 4,
                padding: "2px 8px",
                fontWeight: 500,
              }}
            >
              Sorted by {sortConfig.key} {sortConfig.direction === "desc" ? "↓" : "↑"}
            </span>
            <button
              onClick={() => setSortConfig(null)}
              style={{
                fontSize: 10,
                color: "rgba(13,13,56,0.45)",
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: "2px 4px",
              }}
            >
              ✕
            </button>
          </div>
        )}

        {/* Result count */}
        <span style={{ marginLeft: "auto", fontSize: 10, color: "rgba(13,13,56,0.28)" }}>
          {Array.from(processedGrouped.values()).reduce((acc, g) => acc + g.length, 0)} funds
        </span>
      </div>

      {/* ── Grouped Returns Table ────────────────────────────────────────────── */}
      {isPhone && (
        <div className="tab-rail" style={{ display: "flex", gap: 6, padding: "8px 12px", borderBottom: "1px solid rgba(13,13,56,0.06)" }}>
          {PHONE_SETS.map((x) => {
            const on = x.id === phoneSet;
            return (
              <button key={x.id} onClick={() => setPhoneSet(x.id)} className="keep-dense"
                style={{ padding: "6px 14px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", border: `1px solid ${on ? PATRIA.kingBlue : "rgba(13,13,56,0.14)"}`, background: on ? PATRIA.kingBlue : "#fff", color: on ? "#fff" : "rgba(13,13,56,0.62)" }}>
                {x.label}
              </button>
            );
          })}
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>

          {/* Sticky header */}
          <thead>
            <tr style={{ background: "#F5F7FD" }}>
              {/* FUND — sticky, clickable */}
              <th
                onClick={() => handleSort("fund")}
                style={{
                  position: "sticky",
                  left: 0,
                  zIndex: 10,
                  background: "#F5F7FD",
                  boxShadow: "2px 0 4px rgba(13,13,56,0.06)",
                  padding: isPhone ? "8px 12px" : "8px 18px",
                  textAlign: "left",
                  fontSize: 9,
                  fontWeight: 600,
                  fontFamily: FONT_SECONDARY,
                  color: sortConfig?.key === "fund" ? PATRIA.darkBlue : PATRIA.kingBlue,
                  letterSpacing: "0.08em",
                  minWidth: isPhone ? 120 : 200,
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                FUND {sortIndicator("fund")}
              </th>

              {TABLE_COLS.map((col) => (
                <th
                  key={col.label}
                  onClick={() => col.sortKey && handleSort(col.sortKey)}
                  style={{
                    padding: isPhone ? "8px 8px" : "8px 14px",
                    textAlign: col.right ? "right" : "left",
                    fontSize: 9,
                    fontWeight: 700,
                    fontFamily: FONT_SECONDARY,
                    color: col.sortKey && sortConfig?.key === col.sortKey ? PATRIA.darkBlue : PATRIA.kingBlue,
                    letterSpacing: "0.08em",
                    minWidth: isPhone ? 0 : col.label === "MANAGER" ? 110 : 76,
                    whiteSpace: "nowrap",
                    cursor: col.sortKey ? "pointer" : "default",
                    userSelect: "none",
                  }}
                >
                  {colLabel(col)} {sortIndicator(col.sortKey)}
                </th>
              ))}
            </tr>
          </thead>

          {/* One <tbody> per visible group */}
          {visibleGroups.map((group) => {
            const groupRows = processedGrouped.get(group) ?? [];
            const isMonedaGroup = group === MONEDA;

            return (
              <tbody key={group}>
                {/* Group header row — subtle section divider */}
                <tr>
                  <td
                    colSpan={TOTAL_COLS}
                    className="bg-patria-dark-blue/[0.03] text-patria-dark-blue/60 font-semibold uppercase border-y border-patria-dark-blue/10"
                    style={{
                      position: "sticky",
                      left: 0,
                      padding: "6px 18px",
                      fontSize: 10,
                      letterSpacing: "0.12em",
                    }}
                  >
                    {group}
                  </td>
                </tr>

                {/* Data rows */}
                {groupRows.map((row, i) => {
                  const rowBg = i % 2 === 0 ? "#ffffff" : "#F5F7FD";
                  return (
                    <tr
                      key={`${group}-${row.fund}-${i}`}
                      style={{
                        background: rowBg,
                        borderBottom: "1px solid rgba(13,13,56,0.04)",
                      }}
                    >
                      {/* FUND cell — sticky */}
                      <td
                        style={{
                          position: "sticky",
                          left: 0,
                          zIndex: 5,
                          background: rowBg,
                          boxShadow: "2px 0 4px rgba(13,13,56,0.05)",
                          padding: isPhone ? "9px 12px" : "9px 18px",
                          minWidth: isPhone ? 120 : 200,
                          whiteSpace: isPhone ? "normal" : "nowrap",
                        }}
                      >
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: row.isMoneda ? 600 : 500,
                            color: row.isMoneda ? "#001EAF" : "#0D0D38",
                          }}
                        >
                          {row.fund}
                        </span>
                      </td>

                      {/* Dynamic columns */}
                      {TABLE_COLS.map((col) => {
                        const text = col.textValue(row);
                        const isDash = text === "—";
                        return (
                          <td
                            key={col.label}
                            style={{
                              padding: isPhone ? "9px 8px" : "9px 14px",
                              textAlign: isDash ? "center" : col.right ? "right" : "left",
                              fontFamily: FONT_SECONDARY,
                              fontSize: 12,
                              fontWeight: 500,
                              color: col.color(row),
                              whiteSpace: "nowrap",
                            }}
                          >
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            );
          })}

          {/* Empty state */}
          {visibleGroups.length === 0 && (
            <tbody>
              <tr>
                <td
                  colSpan={TOTAL_COLS}
                  style={{
                    padding: "32px 18px",
                    textAlign: "center",
                    fontSize: 12,
                    color: "rgba(13,13,56,0.28)",
                  }}
                >
                  No funds match the current filters.
                </td>
              </tr>
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}
