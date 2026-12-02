// Rango plausible del FX de una ficha (celda C6 de la hoja: moneda local por USD). Sirve para
// detectar un FX copiado de otra hoja — p.ej. una ficha en BRL con el FX chileno (972,6) —, que
// deja a esa compañía mal convertida en Resumen de Resultados Latam sin otro síntoma visible.
// Rangos anchos a propósito: sólo atrapan el error de moneda, no movimientos del tipo de cambio.
const FX_RANGE: Record<string, [number, number]> = {
  CLP: [500, 1500], BRL: [2, 15], MXN: [8, 40], COP: [1500, 8000],
  PEN: [2, 6], ARS: [100, 10000], UYU: [20, 80],
};

/** true si el FX no parece de esa moneda. USD y monedas sin rango conocido nunca se marcan. */
export function fxLooksWrong(currency: string | null | undefined, fx: number | null | undefined): boolean {
  const ccy = (currency ?? "").trim().toUpperCase();
  if (!ccy || ccy === "USD") return false;
  if (fx == null || !(fx > 0)) return true;
  const rg = FX_RANGE[ccy];
  return !!rg && (fx < rg[0] || fx > rg[1]);
}
