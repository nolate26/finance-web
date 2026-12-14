import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { computePeSummary } from '@/lib/marketIndices';
import { cached, HOUR } from '@/lib/serverCache';
import type { PeHistoryColumnar } from '@/lib/peHistory';

// ---------------------------------------------------------------------------
// Pivot helper: Long → columnar
// Antes viajaba "ancho": un objeto por fecha que repetía el nombre de TODOS los
// índices (con null donde no había dato) → ~4 MB. En columnas, fechas y nombres
// van una sola vez y cada índice es un arreglo alineado con `dates`. La página lo
// vuelve a armar en filas (lib/peHistory.ts) para el gráfico y el export.
// Valores redondeados a 4 decimales: el P/E se muestra con 2.
// ---------------------------------------------------------------------------

function pivotLongToColumnar(
  records: { date: Date; colKey: string; value: number | null }[]
): PeHistoryColumnar {
  const dates: string[] = [];
  const dateIdx = new Map<string, number>();
  for (const r of records) {                      // vienen ordenados por fecha asc
    const d = r.date.toISOString().slice(0, 10);
    if (!dateIdx.has(d)) { dateIdx.set(d, dates.length); dates.push(d); }
  }
  const series: Record<string, (number | null)[]> = {};
  for (const r of records) {
    const col = (series[r.colKey] ??= new Array<number | null>(dates.length).fill(null));
    col[dateIdx.get(r.date.toISOString().slice(0, 10))!] =
      r.value == null || !Number.isFinite(r.value) ? null : Math.round(r.value * 1e4) / 1e4;
  }
  return { dates, series };
}

// ---------------------------------------------------------------------------
// GET /api/economia
// Returns:  { resumenPE, tablaMaestra, historiaPE, updateDate }
// ---------------------------------------------------------------------------

// Las ~89k filas de PeHistorico se leían y pivoteaban en cada visita. Sólo cambian al
// ingerir: se cachea en memoria y /api/ingest invalida (lib/serverCache).
export async function GET() {
  try {
    return NextResponse.json(await cached('economia', 6 * HOUR, buildEconomia));
  } catch (error) {
    console.error('Economía API error:', error);
    return NextResponse.json({ error: 'Error loading economic data' }, { status: 500 });
  }
}

async function buildEconomia() {
    // ── Round 1: fetch all independent data in parallel ────────────────────
    // (PE history full scan + latest snapshotDate for each snapshot table)
    // EquityCompsSnapshot se reemplaza entera en cada corrida (ver /api/ingest), pero se
    // sigue filtrando por la foto más reciente por si quedara más de una.
    const [peHistoricoRaw, latestCompsSnapshot] = await Promise.all([
      prisma.peHistorico.findMany({
        select:  { date: true, indice: true, peValue: true },
        orderBy: { date: 'asc' },
      }),
      prisma.equityCompsSnapshot.findFirst({
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      }),
    ]);

    const compsRows = latestCompsSnapshot
      ? await prisma.equityCompsSnapshot.findMany({
          where: { snapshotDate: latestCompsSnapshot.snapshotDate },
          orderBy: { id: 'asc' },
        })
      : [];

    // ── historiaPE — Long → columnar ───────────────────────────────────────
    // Shape: { dates: ["YYYY-MM-DD", …], series: { "MSCI EM LatAm": [14.2, …], … } }
    // PEHistoryChart slices client-side by selected period (1Y/3Y/5Y/10Y).
    const historiaPE = pivotLongToColumnar(
      peHistoricoRaw.map((r) => ({ date: r.date, colKey: r.indice, value: r.peValue }))
    );

    // ── resumenPE — calculado desde PeHistorico ───────────────────────────
    // Antes salía de PeSummarySnapshot, que con las cargas incrementales del script se
    // calcula sobre ~45 días (y ya venía mal: σ ≈ 0,1). Ahora: último P/E, promedio y
    // desviación de los últimos 10 años, discount = hoy/promedio − 1. Incluye las series
    // "– S&P" (legacy: true) para el selector del gráfico; la tabla las excluye.
    const resumenPE = computePeSummary(peHistoricoRaw);

    // ── tablaMaestra — shape expected by PerformanceTable ─────────────────
    // PerformanceTable expects string keys with Spanish-style column names.
    // EquityCompsSnapshot stores camelCase equivalents.
    // roeTrail is Float? in DB — component expects a string it can parseFloat().
    // Retornos null (p.ej. Merval MXMRVLPA, con historia sólo desde 2026-10) viajan como
    // null y la tabla los muestra como "–".
    const tablaMaestra = compsRows.map((r) => ({
      Ticker: r.ticker,
      Index_Name: r.indexName,
      'Price (Local)': r.priceLocal,
      '1W': r.ret1W,
      '1M': r.ret1M,
      '3M': r.ret3M,
      YTD: r.retYTD,
      '1Y': r.ret1Y,
      '3Y': r.ret3Y,
      '5Y': r.ret5Y,
      '10Y': r.ret10Y,
      'EV/EBITDA (Fwd 12m)': r.evEbitdaFwd,
      'P/U (Fwd 12m)': r.peFwd,
      'ROE (Trailing)': r.roeTrail != null ? String(r.roeTrail) : '',
    }));

    // ── updateDate — formatted as "YYYY-MM-DD HH:MM:SS" ───────────────────
    // Frontend's formatUpdateDate() splits on space → needs that exact format.
    const updateDate = latestCompsSnapshot
      ? latestCompsSnapshot.snapshotDate.toISOString().replace('T', ' ').slice(0, 19)
      : null;

    return {
      resumenPE,
      tablaMaestra,
      historiaPE,
      updateDate,
    };
}
