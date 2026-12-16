"use client";

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { BORDER, FONT_PRIMARY, NUM, PATRIA, SURFACE, TEXT, sentimentColor } from "@/lib/patriaTheme";
import type { BzAttributionResponse, BzPeriod, BzRankRow } from "@/app/api/fondos/attribution-bz/route";
import ExportButtons from "@/components/ExportButtons";
import type { SheetDef } from "@/lib/exportExcel";

/** Una hoja por período: sectores, y debajo los 10 best y 10 worst lado a lado. */
function periodSheet(name: string, p: BzPeriod, diffLabel: string): SheetDef {
  const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
  const rows: (string | number | null)[][] = p.sectors.map((s) => [s.label, round(s.officialBps), round(s.ibovBps), round(s.diffBps)]);
  rows.push([]);
  rows.push(["10 Best___section", "P&L Bps"]);
  rows.push(...p.best.map((r) => [r.label, round(r.bps)]));
  rows.push([]);
  rows.push(["10 Worst___section", "P&L Bps"]);
  rows.push(...p.worst.map((r) => [r.label, round(r.bps)]));
  return {
    name,
    headers: ["Setor", "P&L Oficial (bps)", "P&L Ibovespa Calc (bps)", `${diffLabel} (bps)`],
    rows,
  };
}

interface Props {
  fundId: string;
  displayName: string;
  /** Encabezado de la columna de diferencia: el Excel usa uno distinto en cada fondo. */
  diffLabel: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${MONTHS[parseInt(m) - 1]} ${parseInt(d)}, ${y}`;
}

/** Un decimal, como el Excel; sin "-0.0". */
function fmtBps(v: number | null): string {
  if (v === null) return "—";
  const s = v.toFixed(1);
  return s === "-0.0" ? "0.0" : s;
}

const TH: CSSProperties = { padding: "7px 10px", fontSize: 11 };
const TD: CSSProperties = { padding: "5px 10px", fontSize: 12 };
const TD_NUM: CSSProperties = { ...TD, ...NUM, whiteSpace: "nowrap" };

function SectorTable({ rows, diffLabel }: { rows: BzPeriod["sectors"]; diffLabel: string }) {
  return (
    <table className="patria-table">
      <thead>
        <tr>
          <th style={TH}>Setor</th>
          <th style={TH}>P&amp;L Oficial</th>
          <th style={TH}>P&amp;L Ibovespa Calc</th>
          <th style={TH}>{diffLabel}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const weight = r.isTotal ? 700 : 400;
          const border = r.isTotal ? `2px solid ${PATRIA.kingBlue}` : undefined;
          return (
            <tr key={r.label} style={{ background: r.isTotal ? SURFACE.selected : i % 2 ? SURFACE.subtle : SURFACE.card }}>
              <td style={{ ...TD, borderTop: border }}>{r.label}</td>
              <td style={{ ...TD_NUM, fontWeight: weight, borderTop: border }}>{fmtBps(r.officialBps)}</td>
              <td style={{ ...TD_NUM, fontWeight: weight, borderTop: border }}>{fmtBps(r.ibovBps)}</td>
              <td style={{ ...TD_NUM, fontWeight: 700, borderTop: border, color: sentimentColor(r.diffBps) }}>
                {fmtBps(r.diffBps)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function RankTable({ title, rows }: { title: string; rows: BzRankRow[] }) {
  return (
    <table className="patria-table">
      <thead>
        <tr>
          <th style={TH}>{title}</th>
          <th style={TH}>P&amp;L Bps</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} style={{ background: i % 2 ? SURFACE.subtle : SURFACE.card }}>
            <td style={TD}>{r.label}</td>
            <td style={{ ...TD_NUM, fontWeight: 700, color: sentimentColor(r.bps) }}>{fmtBps(r.bps)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PeriodCard({ title, period, diffLabel }: { title: string; period: BzPeriod; diffLabel: string }) {
  return (
    <section className="card" style={{ overflow: "hidden", padding: 0, minWidth: 0 }}>
      <h2
        style={{
          margin: 0, padding: "10px 14px", fontSize: 14, fontWeight: 700,
          background: PATRIA.darkBlue, color: PATRIA.white, fontFamily: FONT_PRIMARY,
        }}
      >
        {title}
      </h2>
      <div style={{ overflowX: "auto" }}>
        <SectorTable rows={period.sectors} diffLabel={diffLabel} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" style={{ padding: 14 }}>
        <RankTable title="10 Best" rows={period.best} />
        <RankTable title="10 Worst" rows={period.worst} />
      </div>
    </section>
  );
}

export default function BrazilAttribution({ fundId, displayName, diffLabel }: Props) {
  // "" = último informe. El padre monta el componente con key={fundId}: cambiar de
  // fondo vuelve al último.
  const [date, setDate] = useState("");
  const [data, setData] = useState<BzAttributionResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");

  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({ fund: fundId });
    if (date) params.set("date", date);
    fetch(`/api/fondos/attribution-bz?${params}`, { signal: ctrl.signal })
      .then(async (r) => {
        if (r.status === 404) return setStatus("empty");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setData(await r.json());
        setStatus("ready");
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setStatus("error");
      });
    return () => ctrl.abort();
  }, [fundId, date]);

  if (status === "loading") {
    return (
      <div className="card flex items-center justify-center" style={{ height: 180 }}>
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: BORDER.base, borderTopColor: PATRIA.kingBlue }}
        />
      </div>
    );
  }

  if (status !== "ready" || !data) {
    return (
      <div className="card flex items-center justify-center" style={{ minHeight: 180 }}>
        <p style={{ fontSize: 13, color: status === "error" ? PATRIA.pink : TEXT.muted }}>
          {status === "error"
            ? "Could not load attribution data"
            : `No attribution data available for ${displayName}.`}
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <label htmlFor="bz-attr-date" className="text-xs font-medium" style={{ color: TEXT.muted }}>
          Report date:
        </label>
        <select
          id="bz-attr-date"
          value={data.date}
          onChange={(e) => setDate(e.target.value)}
          style={{
            border: `1px solid ${BORDER.base}`, borderRadius: 6, background: SURFACE.subtle,
            fontSize: 13, fontWeight: 500, color: TEXT.body, padding: "0 10px", height: 32, cursor: "pointer",
          }}
        >
          {data.dates.map((d) => (
            <option key={d} value={d}>{fmtDate(d)}</option>
          ))}
        </select>
        <span className="text-xs" style={{ color: TEXT.muted }}>P&amp;L in basis points (bps)</span>
        <ExportButtons
          sheets={() => [
            periodSheet("Mes", data.mtd, diffLabel),
            periodSheet("Ano", data.ytd, diffLabel),
          ]}
          filename={`attribution_${displayName.replace(/\s+/g, "_")}_${data.date}`}
          excelOnly
          style={{ marginLeft: "auto" }}
        />
      </div>

      {/* Mes y año lado a lado, como en el Excel; apilados bajo 1280px. */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <PeriodCard title="Comparativo vs Oficial (Mês)" period={data.mtd} diffLabel={diffLabel} />
        <PeriodCard title="Comparativo vs Oficial (Ano)" period={data.ytd} diffLabel={diffLabel} />
      </div>
    </>
  );
}
