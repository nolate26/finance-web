"use client";

import { PATRIA, FONT_PRIMARY, FONT_SECONDARY, SLOT_COLORS } from "@/lib/patriaTheme";

import { useEffect, useMemo, useState } from "react";
import ValuationTable from "@/components/economia/ValuationTable";
import PerformanceTable from "@/components/economia/PerformanceTable";
import PEHistoryChart from "@/components/economia/PEHistoryChart";
import MacroPanel from "@/components/economia/MacroPanel";
import CommoditiesPanel from "@/components/economia/CommoditiesPanel";
import { Calendar } from "lucide-react";
import ExportButtons from "@/components/ExportButtons";
import type { PeSummaryRow } from "@/lib/marketIndices";
import { peHistoryToRows, type PeHistoryColumnar } from "@/lib/peHistory";

interface EconomiaData {
  resumenPE: PeSummaryRow[];
  tablaMaestra: Record<string, unknown>[];
  historiaPE: PeHistoryColumnar;
  updateDate: string | null;
}

interface MacroData {
  annual: Record<string, unknown>[];
  quarterly: Record<string, unknown>[];
  revisions: Record<string, unknown>[];
  tenYearHistory: Record<string, unknown>[];
}

interface CommoditiesData {
  historical: {
    meta: Record<string, unknown>[];
    series: Record<string, unknown>[];
  };
  projections: Record<string, unknown>[];
}

type View = "valuations" | "macro" | "commodities";

const VIEWS: { key: View; label: string }[] = [
  { key: "valuations", label: "Market Performance / Multiples" },
  { key: "macro", label: "Macro Forecasts" },
  { key: "commodities", label: "Commodity Forecasts" },
];



function formatUpdateDate(d: string): string {
  const [datePart, timePart] = d.split(" ");
  const [y, m, day] = datePart.split("-");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const hhmm = timePart?.slice(0, 5) ?? "";
  return `${months[parseInt(m, 10) - 1]} ${parseInt(day, 10)}, ${y}${hhmm ? ` · ${hhmm}` : ""}`;
}

export default function EconomiaPage() {
  const [data, setData] = useState<EconomiaData | null>(null);
  const [macroData, setMacroData] = useState<MacroData | null>(null);
  const [commoditiesData, setCommoditiesData] = useState<CommoditiesData | null>(null);
  const [loading, setLoading] = useState(true);

  // 2 active indices — slot 0 controlled by table click, slot 1 by dropdown
  const [selectedIndices, setSelectedIndices] = useState<[string, string]>([
    "MSCI EM LatAm", "IPSA (Chile)",
  ]);

  const [view, setView] = useState<View>("valuations");

  // Macro y commodities cargan en paralelo pero NO bloquean la vista por defecto
  // (Valuations): antes la página esperaba a las tres APIs, y commodities era la lenta.
  const [macroLoading, setMacroLoading] = useState(true);
  const [commLoading,  setCommLoading]  = useState(true);

  useEffect(() => {
    fetch("/api/economia")
      .then((r) => (r.ok ? r.json() : null))
      .then((econ) => setData(econ as EconomiaData | null))
      .catch(() => {})
      .finally(() => setLoading(false));
    fetch("/api/macro")
      .then((r) => (r.ok ? r.json() : null))
      .then((macro) => setMacroData(macro as MacroData | null))
      .catch(() => {})
      .finally(() => setMacroLoading(false));
    fetch("/api/commodities")
      .then((r) => (r.ok ? r.json() : null))
      .then((comm) => setCommoditiesData(comm as CommoditiesData | null))
      .catch(() => {})
      .finally(() => setCommLoading(false));
  }, []);

  // La API manda la historia en columnas (liviano); el gráfico y el export usan filas.
  const allHistoriaPE = useMemo(
    () => (data?.historiaPE ? peHistoryToRows(data.historiaPE) : []),
    [data],
  );

  const sectionLoading = (
    <div className="flex items-center justify-center h-48 gap-3">
      <div
        className="w-6 h-6 rounded-full border-2 animate-spin"
        style={{ borderColor: "rgba(32,68,220,0.15)", borderTopColor: "#2044DC" }}
      />
      <p className="text-sm" style={{ color: "rgba(13,13,56,0.62)" }}>Loading…</p>
    </div>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[80dvh]">
        <div className="flex flex-col items-center gap-4">
          <div
            className="w-10 h-10 rounded-full border-2 animate-spin"
            style={{ borderColor: "rgba(32,68,220,0.15)", borderTopColor: "#2044DC" }}
          />
          <p className="text-sm font-secondary tabular-nums" style={{ color: "rgba(13,13,56,0.62)" }}>
            Loading market data...
          </p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-[80dvh]">
        <p style={{ color: "#F8485E" }}>Error loading market data</p>
      </div>
    );
  }

  // All available index names for secondary chart dropdowns. Se arma desde los datos:
  // incluye las series "– S&P" (P/E del índice anterior de IPSA/BVL/Merval), al final.
  const allIndices = data.resumenPE
    .slice()
    .sort((a, b) => Number(a.legacy) - Number(b.legacy) || a.Index.localeCompare(b.Index))
    .map((r) => r.Index);

  return (
    <div className="max-w-[1600px] mx-auto page-shell">
      {/* Page header */}
      {/* Regla 1 — título principal de la vista: banda dark-blue, Aptos Bold. */}
      <div
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6"
        style={{ background: PATRIA.darkBlue, borderRadius: 10, padding: "14px 18px" }}
      >
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: PATRIA.white, fontFamily: FONT_PRIMARY, textTransform: "uppercase", letterSpacing: "0.02em", lineHeight: 1.15, margin: 0 }}>
            Market Overview
          </h1>
          <p style={{ fontSize: 12, marginTop: 5, color: "rgba(255,255,255,0.72)", fontFamily: FONT_SECONDARY, fontWeight: 500, letterSpacing: "0.01em" }}>
            Market performance & multiples · Macro forecasts · Commodity forecasts
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="source-pill source-pill--on-dark">Bloomberg</span>
          {data.updateDate && (
            <div className="source-pill source-pill--on-dark">
              <Calendar size={10} />
              {formatUpdateDate(data.updateDate)}
            </div>
          )}
        </div>
      </div>

      {/* Sub-tab nav */}
      <div
        className="tab-rail flex items-center mb-6"
        style={{
          gap: 2, padding: "3px", borderRadius: 10,
          background: "rgba(13,13,56,0.04)",
          border: "1px solid rgba(13,13,56,0.08)",
          width: "fit-content",
        }}
      >
        {VIEWS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setView(key)}
            className="px-5 py-1.5 rounded-lg text-sm transition-all"
            style={{
              background: view === key ? "#FFFFFF"  : "transparent",
              color:      view === key ? "#0D0D38"  : "rgba(13,13,56,0.62)",
              border:     view === key ? "1px solid rgba(13,13,56,0.11)" : "1px solid transparent",
              boxShadow:  view === key ? "0 1px 3px rgba(13,13,56,0.09)" : "none",
              fontWeight: view === key ? 700 : 500,
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ── VALUATIONS ──────────────────────────────────────────────────────── */}
      {view === "valuations" && (
        <>
          {/* Download Excel / PDF */}
          <div className="flex justify-end mb-3">
            <ExportButtons
              sheets={() => {
                const summaryRows = data.resumenPE
                  .filter((r) => !r.legacy)
                  .map((r) => [r.Index, r["Today (P/E)"] ?? null, r.avg ?? null, r.stdDev ?? null, r.discount ?? null, r.since ?? null]);
                const hist = allHistoriaPE;
                const indices = Object.keys(hist[0] ?? {}).filter((k) => k !== "date");
                const histRows = hist.map((r) => [String(r.date), ...indices.map((idx) => (r[idx] as number | null) ?? null)]);
                return [
                  { name: "PE Summary",  headers: ["Index", "Today P/E", "Avg 10Y", "Std Dev 10Y", "Discount %", "History since"], rows: summaryRows },
                  { name: "PE History",  headers: ["Date", ...indices], rows: histRows },
                ];
              }}
              filename="market_valuations"
              pdf={{ title: "Market Valuations", subtitle: "Source: Bloomberg" }}
            />
          </div>

          {/* Table + 3 stacked charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 mb-5">
            <ValuationTable
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data={data.resumenPE as any}
              selectedIndices={selectedIndices}
              onSelectIndex={(idx) =>
                setSelectedIndices([idx, selectedIndices[1]])
              }
            />

            {/* 2 charts stacked */}
            <div className="flex flex-col gap-4">
              {/* Chart 1 — controlled by table click */}
              <PEHistoryChart
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                allHistory={allHistoriaPE as any}
                selectedIndex={selectedIndices[0]}
                accentColor={SLOT_COLORS[0]}
              />
              {/* Chart 2 — prominent dropdown selector */}
              <PEHistoryChart
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                allHistory={allHistoriaPE as any}
                selectedIndex={selectedIndices[1]}
                availableIndices={allIndices}
                onIndexChange={(idx) =>
                  setSelectedIndices([selectedIndices[0], idx])
                }
                accentColor={SLOT_COLORS[1]}
              />
            </div>
          </div>

          <PerformanceTable
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            data={data.tablaMaestra as any}
          />

          {/* Bloomberg footer */}
          <div className="flex justify-end mt-2">
            <span className="text-xs" style={{ color: "rgba(13,13,56,0.28)" }}>Fuente: Bloomberg</span>
          </div>
        </>
      )}

      {/* ── MACRO ────────────────────────────────────────────────────────────── */}
      {view === "macro" && macroData && (
        <MacroPanel
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          annual={macroData.annual as any}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          revisions={macroData.revisions as any}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tenYearHistory={macroData.tenYearHistory as any}
        />
      )}
      {view === "macro" && !macroData && macroLoading && sectionLoading}
      {view === "macro" && !macroData && !macroLoading && (
        <div className="flex items-center justify-center h-48">
          <p style={{ color: "rgba(13,13,56,0.62)" }}>Macro data unavailable</p>
        </div>
      )}

      {/* ── COMMODITIES ──────────────────────────────────────────────────────── */}
      {view === "commodities" && commoditiesData && (
        <>
          <div className="flex justify-end mb-3">
            <ExportButtons
              sheets={() => {
                type SeriesRow = { date: string; [k: string]: string | number | null };
                const series = commoditiesData.historical.series as SeriesRow[];
                const cols = Object.keys(series[0] ?? {}).filter((k) => k !== "date");
                const rows = series.map((r) => [r.date, ...cols.map((c) => (r[c] as number | null) ?? null)]);
                return [{ name: "Historical Prices", headers: ["Date", ...cols], rows }];
              }}
              filename="commodities_historical"
              pdf={{ title: "Commodities — Historical Prices", subtitle: "Source: Bloomberg" }}
            />
          </div>
          <CommoditiesPanel
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          historical={commoditiesData.historical as any}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          projections={commoditiesData.projections as any}
        />
        </>
      )}
      {view === "commodities" && !commoditiesData && commLoading && sectionLoading}
      {view === "commodities" && !commoditiesData && !commLoading && (
        <div className="flex items-center justify-center h-48">
          <p style={{ color: "rgba(13,13,56,0.62)" }}>Commodities data unavailable</p>
        </div>
      )}
    </div>
  );
}
