// Años de dividendos que muestra Stock Selection Chile (grupo "Dividendos").
//
// ÚNICO lugar a tocar para cambiar de año: la API carga esos años del modelo y la vista arma
// un par de columnas (Pol Div + Yield) por cada uno, en este orden. Ejemplos:
//   [2026]        → Pol 26E · Yield 26E
//   [2027, 2028]  → Pol 27E · Yield 27E · Pol 28E · Yield 28E
//
// Cada año usa SU dividendo: el que trae el modelo del analista para ese año. Si el modelo no
// trae la línea de dividendos, payout(Y) × utilidad(Y−1).
export const SS_DIV_YEARS: number[] = [2026];
