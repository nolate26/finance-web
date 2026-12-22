// Bloque "Stock Selection" de la hoja "Send Ficha": filas justo bajo el encabezado de períodos
// (fila 9) con la data que va al SS, que puede diferir de los estados (revenue proporcional,
// EBITDA ajustado, etc.). Lo suben las macros SubirFicha (empresas) y SubirFichaBanco (bancos)
// como una sección más.
//
// Si una ficha trae esta sección, Stock Selection toma de acá TODO lo que no son acciones
// (las acciones siguen saliendo de "# Shares (mn)" del Income Statement). Sin la sección, el
// endpoint usa las líneas de siempre de los estados (Resumen de Resultados las sigue usando),
// pero la vista del SS deja esos fundamentales vacíos y en rojo ("sin bloque SS").
export const SS_SECTION = "Stock Selection";

type SsLine = { metric: string; line: string; stock: boolean };

/** Empresas: métrica de Stock Selection → nombre exacto de la línea en el bloque. */
export const SS_LINES: readonly SsLine[] = [
  { metric: "revenue",           line: "Revenues SS",               stock: false },
  { metric: "ebitda",            line: "EBITDA SS",                 stock: false },
  { metric: "ebit",              line: "EBIT SS",                   stock: false },
  { metric: "utilidad",          line: "Controlling Net Income SS", stock: false },
  { metric: "debt",              line: "Total Net Debt SS",         stock: true },
  { metric: "equity",            line: "Controlling Equity SS",     stock: true },
  { metric: "minority_interest", line: "Minorities SS",             stock: true },
];

/** Bancos: sin EBITDA, EBIT ni deuda neta; el patrimonio es el Tangible Equity. */
export const SS_BANK_LINES: readonly SsLine[] = [
  { metric: "revenue",           line: "Revenues SS",               stock: false },
  { metric: "utilidad",          line: "Controlling Net Income SS", stock: false },
  { metric: "equity",            line: "Tangible Equity SS",        stock: true },
  { metric: "minority_interest", line: "Minorities SS",             stock: true },
];

export const ssLinesOf = (kind: "company" | "bank"): readonly SsLine[] => (kind === "bank" ? SS_BANK_LINES : SS_LINES);

/** Saldos de balance del bloque (sin valor propio en LTM / acumulado: se usa el del trimestre). */
export const SS_STOCK_LINES = new Set<string>([...SS_LINES, ...SS_BANK_LINES].filter((l) => l.stock).map((l) => l.line));
