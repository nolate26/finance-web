// Descuento de holdings (Chile → Descuentos). Tipos de la API y el cálculo, sin React ni Prisma.
//
//   M. Cap    = precio × acciones (públicas) | equity de la hoja Send Dcto (privadas)
//   Valor inv = participación × M. Cap de la filial
//   % Activo  = valor inv / Σ valor inv del holding
//   NAV       = Σ valor inv − deuda neta individual del holding
//   Descuento = M. Cap del holding / NAV − 1   (negativo = transa bajo su NAV)
//
// Todo en USD mn: CLP ÷ TC; otra moneda × su cruce contra el USD.

export interface DctoListed {
  bbg: string;
  name: string;
  price: number | null;
  priceCcy: string | null;
  retMonth: number | null; retYtd: number | null; retYear: number | null; ret5y: number | null;
  /** M. Cap por serie, en millones de su moneda de cotización (doble serie = A y B). */
  mcap: { value: number; ccy: string }[];
  debt: number | null;       // deuda neta, millones de debtCcy
  debtCcy: string | null;
  /** "ss" = bloque Stock Selection (deuda individual); "balance" = la ficha no trae el bloque. */
  debtSource: "ss" | "balance" | null;
  bank: boolean;             // banco: deuda neta y FV no aplican
}
export interface DctoStakeRow {
  name: string; pct: number; ccy: string; isPrivate: boolean;
  listed: DctoListed | null; // null en privadas
  equity: number | null; debt: number | null; // sólo privadas, millones de ccy
}
export interface DctoHoldingRow {
  ticker: string; listed: DctoListed; stakes: DctoStakeRow[];
  avg5y: number | null; upper: number | null; lower: number | null;
  updatedAt: string;
}
export interface DescuentosPayload {
  withPrices: boolean;
  periods: { fy: number; q: number; label: string }[];
  selFy: number; selQ: number; periodN: string | null;
  fx: number | null;                       // CLP por USD de las fichas del período
  cross: Record<string, number | null>;    // moneda (≠ CLP/USD) → USD por unidad
  returnsAsOf: string | null;
  holdings: DctoHoldingRow[];
}

export interface FxSet { tc: number; cross: Record<string, number | null> }

export function toUsd(v: number | null | undefined, ccy: string | null | undefined, fx: FxSet): number | null {
  if (v == null || !isFinite(v) || !ccy) return null;
  if (ccy === "USD") return v;
  if (ccy === "CLP") return fx.tc > 0 ? v / fx.tc : null;
  const x = fx.cross[ccy];
  return x ? v * x : null;
}

export interface CalcRow { mcap: number | null; debt: number | null; fv: number | null }
export interface CalcStake extends CalcRow { inv: number | null; weight: number | null }
export interface CalcHolding extends CalcRow {
  inv: number | null; dnInd: number | null; nav: number | null; discount: number | null;
  stakes: CalcStake[];
  missing: string[]; // qué falta para poder calcular el NAV
  alert: "high" | "low" | null;
}

const sumFv = (m: number | null, d: number | null) => (m == null || d == null ? null : m + d);
const mcapUsd = (l: DctoListed, fx: FxSet): number | null => {
  if (!l.mcap.length) return null;
  let s = 0;
  for (const p of l.mcap) { const v = toUsd(p.value, p.ccy, fx); if (v == null) return null; s += v; }
  return s;
};

export function calcHolding(h: DctoHoldingRow, fx: FxSet): CalcHolding {
  const missing: string[] = [];
  const base = h.stakes.map((s) => {
    const mcap = s.listed ? mcapUsd(s.listed, fx) : toUsd(s.equity, s.ccy, fx);
    const debt = s.listed ? toUsd(s.listed.debt, s.listed.debtCcy, fx) : toUsd(s.debt, s.ccy, fx);
    if (mcap == null) missing.push(`M. Cap de ${s.listed?.name ?? s.name}`);
    return { mcap, debt, fv: sumFv(mcap, debt), inv: mcap == null ? null : s.pct * mcap };
  });
  // Σ sólo si están todas: con una filial sin valor el NAV saldría subestimado y el descuento,
  // falso, sin nada que lo delate.
  const inv = base.some((b) => b.inv == null) ? null : base.reduce((a, b) => a + b.inv!, 0);

  const mcap = mcapUsd(h.listed, fx);
  if (mcap == null) missing.push(`M. Cap de ${h.listed.name}`);
  // Del holding sólo sirve la deuda INDIVIDUAL (bloque Stock Selection). La del balance es la
  // consolidada, que ya incluye la de las filiales: restarla del NAV la contaría dos veces.
  const debt = h.listed.debtSource === "ss" ? toUsd(h.listed.debt, h.listed.debtCcy, fx) : null;
  if (debt == null) missing.push(`deuda neta individual de ${h.listed.name} (bloque Stock Selection de su ficha)`);

  const nav = inv == null || debt == null ? null : inv - debt;
  const discount = mcap == null || nav == null || nav <= 0 ? null : mcap / nav - 1;
  const d = discount == null ? null : -discount;
  return {
    mcap, debt, fv: sumFv(mcap, debt), inv, dnInd: debt, nav, discount, missing,
    alert: d == null ? null : h.upper != null && d > h.upper ? "high" : h.lower != null && d < h.lower ? "low" : null,
    stakes: base.map((b) => ({ ...b, weight: b.inv == null || !inv ? null : b.inv / inv })),
  };
}

// Bolsa de Bloomberg → sufijo de Yahoo, para filiales extranjeras que no están en la maestra.
const YAHOO_SUFFIX: Record<string, string> = {
  CI: ".SN", FP: ".PA", US: "", UN: "", UW: "", UQ: "", SM: ".MC", SQ: ".MC", GR: ".DE", GY: ".DE", LN: ".L", IM: ".MI",
  NA: ".AS", BB: ".BR", SW: ".SW", SE: ".SW", BZ: ".SA", BS: ".SA", MM: ".MX", CB: ".CL", AR: ".BA", PE: ".LM", CN: ".TO", AU: ".AX",
};
/** "NEX FP" → "NEX.PA". Bolsa desconocida → null (antes que adivinar otro papel). */
export function bbgToYahoo(bbg: string): string | null {
  const m = bbg.trim().toUpperCase().match(/^(\S+) ([A-Z]{2})$/);
  if (!m || !(m[2] in YAHOO_SUFFIX)) return null;
  return m[1].replace("/", "-") + YAHOO_SUFFIX[m[2]];
}
