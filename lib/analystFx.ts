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

export type FxKind = "none" | "scale" | "fx" | "unknown";

export interface FxReading {
  kind:   FxKind;
  value:  number | null;   // fx_eop tal cual
  /** Texto principal: "1 USD = 1.000 CLP" · "Escala ×0,001 (mn → miles de mn)" · "Sin conversión". */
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
  v.toLocaleString("es-CL", { maximumFractionDigits: v >= 100 ? 1 : v >= 1 ? 4 : 6 });

/** Valor crudo del FX para las celdas de la tabla. */
export const fmtFxRaw = (v: number | null): string =>
  v == null ? "—" : v.toLocaleString("en-US", { maximumSignificantDigits: 6 });

export function readFxEop(fx: number | null, modelCcyRaw: string | null, listingCcyRaw: string | null): FxReading {
  const model = ccyCode(modelCcyRaw), listing = ccyCode(listingCcyRaw);
  if (fx == null || !isFinite(fx) || fx <= 0) {
    return { kind: "none", value: null, text: "Sin FX en el modelo", detail: "El modelo no trae fx_eop: el market cap se toma sin convertir (× 1)." };
  }
  const same = model != null && listing != null && model === listing;
  const unknown = model == null || listing == null;

  if (Math.abs(fx - 1) < 1e-9) {
    return {
      kind: "none", value: fx, text: "Sin conversión (× 1)",
      detail: same || unknown
        ? `Precio × acciones queda en la escala del modelo${model ? ` (${model})` : ""}.`
        : `OJO: el modelo está en ${model} y la acción cotiza en ${listing}, pero el FX es 1: el market cap no se convierte.`,
    };
  }

  if (same) {
    const pow = Math.round(Math.log10(fx));
    const isPow10 = Math.abs(Math.log10(fx) - pow) < 1e-6;
    if (!isPow10) {
      // Misma moneda pero no es potencia de 10: parece un tipo de cambio (o una escala mal
      // cargada, ej. 1/950). No se puede leer en claro → se muestra crudo y se avisa.
      return {
        kind: "unknown", value: fx, text: `× ${fmtFxRaw(fx)}`,
        detail: `OJO: modelo y cotización figuran en ${model}, pero el fx_eop (${fmtFxRaw(fx)}) no es una escala limpia (0,001, 1…). `
          + `Puede ser un tipo de cambio o la moneda de cotización estar mal registrada. Revisar con el analista.`,
      };
    }
    const scale = pow === -3 ? " (mn → miles de mn)" : pow === 3 ? " (miles de mn → mn)" : "";
    return {
      kind: "scale", value: fx,
      text: `Escala × ${fmtFxRaw(fx)}${scale}`,
      detail: `Modelo y cotización en ${model}: el fx_eop no es un tipo de cambio sino un factor de escala sobre precio × acciones.`,
    };
  }

  if (unknown) {
    return {
      kind: "unknown", value: fx, text: `× ${fmtFxRaw(fx)}`,
      detail: `fx_eop = ${fmtFxRaw(fx)} (precio × acciones → moneda del modelo). No se conoce ${model ? "la moneda de cotización" : "la moneda del modelo"} para interpretarlo.`,
    };
  }

  // Monedas distintas: market cap (listing) × fx = moneda del modelo → 1 modelo = 1/fx listing.
  const perModel = 1 / fx;
  return {
    kind: "fx", value: fx,
    text: perModel >= 1 ? `1 ${model} = ${fmtRate(perModel)} ${listing}` : `1 ${listing} = ${fmtRate(fx)} ${model}`,
    detail: `Tipo de cambio que eligió el analista: precio × acciones (${listing}) × ${fmtFxRaw(fx)} = market cap en ${model}. `
      + `Afecta el market cap, los múltiplos, la TIR y el precio implícito del DCF.`,
  };
}

/** fx_consensus en claro (sólo interesa si no es 1). */
export function readFxConsensus(fx: number | null, modelCcyRaw: string | null): string | null {
  if (fx == null || !isFinite(fx) || Math.abs(fx - 1) < 1e-9) return null;
  const model = ccyCode(modelCcyRaw);
  return `Consenso: modelo${model ? ` (${model})` : ""} × ${fmtFxRaw(fx)}`;
}
