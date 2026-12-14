// Índices de renta variable de Market Overview (/economia). Las claves son los nombres
// visibles que manda Macro_to_db.py (EquityCompsSnapshot.indexName / PeHistorico.indice);
// los tickers de Bloomberg pueden cambiar detrás de un mismo nombre (2026-12: IPSA → MXIPSAGC,
// BVL → MXNUPEGE, Merval → MXMRVLPA), por eso nunca se usa el ticker como clave.
export const INDEX_GROUPS: { label: string; indices: string[] }[] = [
  { label: "MUNDO",  indices: ["MSCI World ACWI"] },
  { label: "LATAM",  indices: ["MSCI EM LatAm", "MSCI EM LatAm Small Cap", "MSCI EM Small Cap", "IPSA (Chile)", "Bovespa (Brasil)", "Mexbol (Mexico)", "Merval (Argentina)", "Colcap (Colombia)", "BVL (Peru)", "SMLLBV (Brasil)"] },
  { label: "EEUU",   indices: ["Dow Jones (US)", "S&P 500 (US)", "Nasdaq 100 (US)", "Russell 2000 (US)"] },
  { label: "EUROPA", indices: ["Stoxx Europe 600", "FTSE 100 (UK)", "DAX (Alemania)", "CAC 40 (Francia)", "Swiss Market (Suiza)"] },
  { label: "ASIA",   indices: ["Nikkei 225 (Japon)", "Topix Index (Japon)", "Hang Seng (Hong Kong)", "Hang Seng Tech (Hong Kong)", "CSI 300 (China)", "Kospi Index (Corea)", "S&P/ASX 200 (Australia)", "Nifty 50 (India)"] },
];

export const ALL_GROUPED = new Set(INDEX_GROUPS.flatMap((g) => g.indices));

// P/E histórico de IPSA, BVL y Merval con el índice anterior (S&P / local), renombrado el
// 2026-12 a "<nombre> – S&P" para no mezclarlo con la serie MSCI nueva. Sólo se ofrece en
// el selector del gráfico; no entra en la tabla de valuación.
export const LEGACY_PE_SUFFIX = " – S&P";
export const isLegacyPe = (name: string) => name.endsWith(LEGACY_PE_SUFFIX);

// Ventana del promedio / desviación del P/E: 10 años hacia atrás desde el último dato.
export const PE_WINDOW_YEARS = 10;

export interface PeSummaryRow {
  Index: string;
  "Today (P/E)": number | null;
  /** Fecha (YYYY-MM-DD) del último P/E. */
  asOf: string | null;
  /** Promedio del P/E en la ventana de 10 años. */
  avg: number | null;
  /** Desviación estándar muestral en la misma ventana. */
  stdDev: number | null;
  /** today / avg − 1, en % (−5.2 = 5,2% de descuento). */
  discount: number | null;
  /** 'YYYY-MM' del primer dato cuando la historia es menor a 10 años; null si cubre la ventana. */
  since: string | null;
  legacy: boolean;
}

/** Resumen de P/E por índice desde la serie diaria (PeHistorico), ordenada o no. */
export function computePeSummary(rows: { date: Date; indice: string; peValue: number | null }[]): PeSummaryRow[] {
  const byIndex = new Map<string, { date: Date; v: number }[]>();
  for (const r of rows) {
    if (r.peValue == null || !Number.isFinite(r.peValue)) continue;
    let arr = byIndex.get(r.indice);
    if (!arr) byIndex.set(r.indice, (arr = []));
    arr.push({ date: r.date, v: r.peValue });
  }

  const out: PeSummaryRow[] = [];
  for (const [index, pts] of byIndex) {
    pts.sort((a, b) => a.date.getTime() - b.date.getTime());
    const last = pts[pts.length - 1];
    const from = new Date(last.date);
    from.setUTCFullYear(from.getUTCFullYear() - PE_WINDOW_YEARS);
    const win = pts.filter((p) => p.date >= from).map((p) => p.v);

    const n = win.length;
    const avg = n ? win.reduce((s, v) => s + v, 0) / n : null;
    const stdDev = avg != null && n > 1
      ? Math.sqrt(win.reduce((s, v) => s + (v - avg) ** 2, 0) / (n - 1))
      : null;
    const today = last.v;
    // Historia más corta que la ventana: el primer dato es posterior al inicio (con 1 mes de holgura).
    const slack = new Date(from);
    slack.setUTCMonth(slack.getUTCMonth() + 1);

    out.push({
      Index: index,
      "Today (P/E)": today,
      asOf: last.date.toISOString().slice(0, 10),
      avg,
      stdDev,
      discount: avg != null && avg > 0 ? (today / avg - 1) * 100 : null,
      since: pts[0].date > slack ? pts[0].date.toISOString().slice(0, 7) : null,
      legacy: isLegacyPe(index),
    });
  }
  return out;
}
