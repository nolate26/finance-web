// Tickers Bloomberg de los que salen los retornos de las filas agregadas de Stock Selection
// (índices y fondos propios). Se leen de ticker_return_snapshot, igual que los de una acción.
// Nunca se ponderan los retornos de los miembros/posiciones: eso ignora flujos y rebalanceo.
// Lo que no esté acá (IGPA MCSC, Orange, FIMs) muestra los retornos en blanco.
// Normalizados como los guarda el ingest (normBBG): mayúsculas y sin " Equity".

// Nombre del índice en index_membership → ticker.
const INDEX_TICKERS: Record<string, string> = {
  "IPSA":    "MXIPSAGC INDEX",
  "IGPA":    "MXIGPAGC INDEX",
  "FTSE":    "TNOR175C INDEX",
  "IGPA LC": "MXIGPLGC INDEX",
  "IGPA MC": "MXIGPMGC INDEX",
  "IGPA SC": "MXIGPSGC INDEX",
};

// Nombre del fondo (columna del Excel de carteras) → ticker de su cuota.
const FUND_TICKERS: Record<string, string> = {
  "PIONERO": "CFIMPIO CI", // Moneda Pionero, serie A
  "MRV":     "CFIMRVC CI", // Moneda Renta Variable, serie A
};

const key = (name: string) => name.trim().toUpperCase();
export const indexTicker = (index: string): string | null => INDEX_TICKERS[key(index)] ?? null;
export const fundTicker  = (fondo: string): string | null => FUND_TICKERS[key(fondo)] ?? null;

export const AGG_TICKER_LIST: string[] = [...Object.values(INDEX_TICKERS), ...Object.values(FUND_TICKERS)];
