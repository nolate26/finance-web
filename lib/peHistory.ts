/**
 * Historia de P/E por índice en formato columnar, tal como la manda /api/economia:
 * `dates` una sola vez y, por índice, un arreglo de valores alineado con `dates`
 * (null donde no hay dato). Pesa una fracción del formato "ancho" de antes.
 */
export interface PeHistoryColumnar {
  dates:  string[];                              // YYYY-MM-DD, ascendente
  series: Record<string, (number | null)[]>;     // índice → valores alineados con dates
}

/**
 * Columnar → filas anchas `{ date, "<índice>": valor | null, … }`, la forma que usan
 * PEHistoryChart y el export a Excel. Se arma en el navegador: la red es lo caro,
 * no esto.
 */
export function peHistoryToRows(h: PeHistoryColumnar): Record<string, string | number | null>[] {
  const names = Object.keys(h.series);
  return h.dates.map((date, i) => {
    const row: Record<string, string | number | null> = { date };
    for (const n of names) row[n] = h.series[n][i];
    return row;
  });
}
