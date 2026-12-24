// Último precio de Yahoo. Lo comparten Stock Selection y Descuentos (Chile), para que un mismo
// papel no muestre dos precios distintos según la vista.
import YahooFinance from "yahoo-finance2";

// `validation.logErrors: false` — Yahoo devuelve `meta.currency: null` en listados nuevos
// (PAMPA.SN, recién renombrada), y el esquema de la librería exige string: tira y escupe
// media pantalla de log en CADA pedido de precio. El error se sigue lanzando y lo atrapa
// fetchPrice, que cae a quote(); lo único que se apaga es el ruido en la consola.
export const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"], validation: { logErrors: false } });

// ── Precio (Yahoo) ──────────────────────────────────────────────────────────────
// SÓLO el último precio. Los retornos ya NO se calculan acá: se cargan a
// ticker_return_snapshot desde Bloomberg (POST /api/ingest, table "TickerReturnSnapshot").
//
// Por qué se sacaron: la serie diaria de Yahoo para .SN inventa barras — volumen 0 y
// OHLC plano copiando el último cierre real — 24 de las últimas 120 en TODOS los papeles
// líquidos, con un bloque de 13 días hábiles seguidos; y omite sesiones (falta 2025-12-31,
// que es la base del YTD). Contra Bloomberg, CAP daba 1 mes −15.7% vs −14.8% y YTD −28.2%
// vs −29.0%, porque la fecha base caía sobre una barra inventada o faltante. El último
// precio puntual sí es correcto y se contrasta contra el cierre, así que se conserva.
const DAY = 86400000;
interface YChartQuote { date: Date; close: number | null }
interface YChart { meta?: { currency?: string; regularMarketPrice?: number }; quotes: YChartQuote[] }
export interface PriceData { price: number | null; currency: string | null }

async function priceFromChart(ticker: string): Promise<PriceData | null> {
  try {
    const period2 = new Date();
    // 90 días: suficiente para tener un cierre real incluso en los papeles que pasan
    // semanas sin operar (AFPCAPITAL.SN no transa desde jun-2026).
    const period1 = new Date(period2.getTime() - 90 * DAY);
    const chart = (await yf.chart(ticker, { period1, period2, interval: "1d" })) as YChart;

    let last: number | null = null, lastT = -Infinity;
    for (const q of chart.quotes ?? []) {
      if (q.close == null || !isFinite(q.close) || !q.date) continue;
      const t = new Date(q.date).getTime();
      if (t >= lastT) { lastT = t; last = q.close; }
    }
    if (last == null) return null;

    // meta.regularMarketPrice suele ir un día más adelante que la serie de cierres y es el
    // que calza con la referencia, así que se prefiere. Pero en papeles sin volumen Yahoo
    // devuelve ahí un precio indicativo que no corresponde: AFPCAPITAL.SN informa 310
    // contra un último cierre real de 247,5 (+25%) tras 14 ruedas sin operar. Por eso se
    // acepta sólo si está dentro de ±15% del último cierre; si no, se cae al cierre.
    const meta = chart.meta?.regularMarketPrice;
    const metaOk = meta != null && isFinite(meta) && meta > 0 && last > 0 && Math.abs(meta / last - 1) <= 0.15;
    return { price: metaOk ? meta : last, currency: chart.meta?.currency ?? null };
  } catch {
    return null;
  }
}

/**
 * Precio de una acción: chart primero, quote de respaldo.
 *
 * El respaldo NO es defensivo de más — es la única vía para los listados recién renombrados.
 * Con PAMPA.SN (ex Oro Blanco) Yahoo manda `meta.currency: null`, el esquema de la librería
 * lo rechaza y `chart()` LANZA; antes eso se tragaba en el catch y la fila quedaba sin
 * precio pese a que el símbolo existe y cotiza. `quote()` sobre el mismo símbolo devuelve
 * 10,6 sin chistar. Al revés también pasa: ORO-BLANCO.SN todavía da chart pero ya no da
 * quote. Los dos símbolos son el mismo papel en distintas etapas de la migración, así que
 * hace falta probar las dos vías.
 */
export async function fetchPrice(ticker: string): Promise<PriceData | null> {
  const porChart = await priceFromChart(ticker);
  if (porChart?.price != null) return porChart;
  try {
    const q = await yf.quote(ticker);
    const p = q?.regularMarketPrice;
    if (p != null && isFinite(p) && p > 0) return { price: p, currency: q?.currency ?? null };
  } catch { /* sin quote tampoco: la fila queda sin precio */ }
  return null;
}

export async function fetchPricesChunked(tickers: string[]): Promise<Map<string, PriceData>> {
  const out = new Map<string, PriceData>();
  const CHUNK = 8;
  for (let i = 0; i < tickers.length; i += CHUNK) {
    const batch = tickers.slice(i, i + CHUNK);
    const res = await Promise.all(batch.map((t) => fetchPrice(t)));
    res.forEach((p, j) => { if (p) out.set(batch[j], p); });
  }
  return out;
}
