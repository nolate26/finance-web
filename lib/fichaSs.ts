// Bloque "Stock Selection" de la hoja "Send Ficha" (empresas): filas justo bajo el encabezado
// de períodos (fila 9) con la data que va al SS, que puede diferir de los estados (revenue
// proporcional, EBITDA ajustado, etc.). Lo sube la macro SubirFicha como una sección más.
//
// Si una ficha trae esta sección, Stock Selection toma de acá TODO lo que no son acciones
// (las acciones siguen saliendo de "# Shares (mn)" del Income Statement). Sin la sección,
// usa las líneas de siempre de los estados (transición mientras se re-suben las fichas).
export const SS_SECTION = "Stock Selection";

/** Métrica de Stock Selection → nombre exacto de la línea en el bloque. */
export const SS_LINES = [
  { metric: "revenue",           line: "Revenues SS",               stock: false },
  { metric: "ebitda",            line: "EBITDA SS",                 stock: false },
  { metric: "ebit",              line: "EBIT SS",                   stock: false },
  { metric: "utilidad",          line: "Controlling Net Income SS", stock: false },
  { metric: "debt",              line: "Total Net Debt SS",         stock: true },
  { metric: "equity",            line: "Controlling Equity SS",     stock: true },
  { metric: "minority_interest", line: "Minorities SS",             stock: true },
] as const;

export const SS_LINE_NAMES: readonly string[] = SS_LINES.map((l) => l.line);
/** Saldos de balance del bloque (sin valor propio en LTM / acumulado: se usa el del trimestre). */
export const SS_STOCK_LINES = new Set<string>(SS_LINES.filter((l) => l.stock).map((l) => l.line));
