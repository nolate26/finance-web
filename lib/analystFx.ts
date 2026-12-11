// FX del analista en el modelo (model_financials / bank_financials, por año):
//
//   fx_eop        → lleva precio × acciones (moneda de COTIZACIÓN) a la moneda/escala del
//                   MODELO. Es lo que usa el market cap y, con él, todos los múltiplos, la TIR
//                   y el precio implícito del DCF.
//   fx_consensus  → lleva los números del modelo a la moneda del CONSENSO Bloomberg.
//
// fx_eop no siempre es un tipo de cambio. Si el modelo está en la MISMA moneda en que cotiza
// la acción, es sólo un factor de escala (Andina: CLP bn → 0,001). Si las monedas difieren,
// es el tipo de cambio que eligió el analista (Enaex: modelo en USD, cotiza en CLP → 0,001 =
// 1 USD = 1.000 CLP). Esta función decide cuál es y lo escribe en claro.
//
// En pantalla sólo se muestra el TIPO DE CAMBIO (fxRate): los factores de escala (0,001, 1…)
// no se muestran, son internos del cálculo del market cap.

export type FxKind = "none" | "scale" | "fx" | "unknown";

export interface FxReading {
  kind:   FxKind;
  value:  number | null;   // fx_eop tal cual
  /** Texto principal: "1 USD = 1,000 CLP" · "Same currency (scale ×0.001)" · "No conversion". */
  text:   string;
  /** Detalle técnico para el tooltip. */
  detail: string;
}

/** "USD mn" / "CLP bn" / "usd" → "USD"; null si no se reconoce. */
export function ccyCode(raw: string | null | undefined): string | null {
  const m = raw?.trim().toUpperCase().match(/^[A-Z]{3}/);
  return m ? m[0] : null;
}

const fmtRate = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 1 : v >= 1 ? 4 : 6 });

/** Valor crudo del FX (tooltips / export). */
export const fmtFxRaw = (v: number | null): string =>
  v == null ? "—" : v.toLocaleString("en-US", { maximumSignificantDigits: 6 });

export function readFxEop(fx: number | null, modelCcyRaw: string | null, listingCcyRaw: string | null): FxReading {
  const model = ccyCode(modelCcyRaw), listing = ccyCode(listingCcyRaw);
  if (fx == null || !isFinite(fx) || fx <= 0) {
    return { kind: "none", value: null, text: "No FX in the model", detail: "The model has no fx_eop: market cap is taken as is (× 1)." };
  }
  const same = model != null && listing != null && model === listing;
  const unknown = model == null || listing == null;

  if (Math.abs(fx - 1) < 1e-9) {
    return {
      kind: "none", value: fx, text: "No conversion",
      detail: same || unknown
        ? `Price × shares is already in the model's scale${model ? ` (${model})` : ""}.`
        : `WARNING: the model is in ${model} and the stock trades in ${listing}, but FX is 1: market cap is not converted.`,
    };
  }

  if (same) {
    const pow = Math.round(Math.log10(fx));
    const isPow10 = Math.abs(Math.log10(fx) - pow) < 1e-6;
    if (!isPow10) {
      return {
        kind: "unknown", value: fx, text: `× ${fmtFxRaw(fx)}`,
        detail: `WARNING: model and listing are both ${model}, but fx_eop (${fmtFxRaw(fx)}) is not a clean scale (0.001, 1…). `
          + `It may be an FX rate or the listing currency may be wrong. Check with the analyst.`,
      };
    }
    return {
      kind: "scale", value: fx,
      text: `Same currency (${model})`,
      detail: `Model and listing in ${model}: fx_eop ${fmtFxRaw(fx)} is not an FX rate, only a scale factor on price × shares.`,
    };
  }

  if (unknown) {
    return {
      kind: "unknown", value: fx, text: `× ${fmtFxRaw(fx)}`,
      detail: `fx_eop = ${fmtFxRaw(fx)} (price × shares → model currency). The ${model ? "listing" : "model"} currency is unknown, so it can't be read as a rate.`,
    };
  }

  // Monedas distintas: market cap (listing) × fx = moneda del modelo → 1 modelo = 1/fx listing.
  const perModel = 1 / fx;
  return {
    kind: "fx", value: fx,
    text: perModel >= 1 ? `1 ${model} = ${fmtRate(perModel)} ${listing}` : `1 ${listing} = ${fmtRate(fx)} ${model}`,
    detail: `Analyst's FX: price × shares (${listing}) × ${fmtFxRaw(fx)} = market cap in ${model}. `
      + `Drives market cap, multiples, IRR and the DCF implied price.`,
  };
}

/**
 * Sólo el tipo de cambio, sin escalas: { rate, pair } con rate ≥ 1 ("1,000" · "CLP/USD"),
 * o null cuando fx_eop es una escala, 1 o no se puede leer.
 */
export function fxRate(fx: number | null, modelCcyRaw: string | null, listingCcyRaw: string | null):
  { rate: number; pair: string } | null {
  const r = readFxEop(fx, modelCcyRaw, listingCcyRaw);
  if (r.kind !== "fx" || r.value == null) return null;
  const model = ccyCode(modelCcyRaw)!, listing = ccyCode(listingCcyRaw)!;
  return r.value <= 1
    ? { rate: 1 / r.value, pair: `${listing}/${model}` }
    : { rate: r.value,     pair: `${model}/${listing}` };
}

export const fmtFxRate = (v: number | null): string => (v == null ? "—" : fmtRate(v));

/** fx_consensus útil: null si es 1 o una potencia de 10 (escala, no tipo de cambio). */
export function consensusFxRate(fx: number | null): number | null {
  if (fx == null || !isFinite(fx) || fx <= 0) return null;
  const l = Math.log10(fx);
  return Math.abs(l - Math.round(l)) < 1e-6 ? null : fx;
}
