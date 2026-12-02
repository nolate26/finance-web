import { prisma } from "@/lib/prisma";
import { normBBG } from "@/lib/bbg";

// Chile vs Latam para las vistas que salen de las fichas (Last Ficha, Resumen de Resultados).
//
// La regla es empresas_industrias_v2.country_risk: "CL" → Chile; cualquier otro país (BR, MX,
// PE, CO, AR…) → Latam. Así una ficha de Ecorodovias (ECOR3 BZ) cae sola en Latam, y LATAM
// Airlines (LTM CI, country_risk CL) se queda en Chile. Un ticker que no está en la maestra
// no puede tener ficha (FK), pero por las dudas va a Chile, que es donde se veía antes.

export type Region = "chile" | "latam";

export const parseRegion = (v: string | null | undefined): Region => (v === "latam" ? "latam" : "chile");

export const regionOfCountry = (countryRisk: string | null | undefined): Region =>
  !countryRisk || countryRisk.trim().toUpperCase() === "CL" ? "chile" : "latam";

export interface MaestraInfo { region: Region; name: string | null; industria: string | null }

/** normBBG(ticker) → región, nombre (sin sufijo de serie) e industria, desde la maestra. */
export async function loadMaestraByTicker(): Promise<Map<string, MaestraInfo>> {
  const emp = await prisma.empresasIndustriasV2.findMany({
    select: { tickerBloomberg: true, countryRisk: true, nombreChile: true, nombreLatam: true, industriaChile: true, industriaGics: true },
  });
  const m = new Map<string, MaestraInfo>();
  for (const e of emp) {
    const k = normBBG(e.tickerBloomberg);
    if (!k || m.has(k)) continue;
    // nombre_chile de una serie viene como "Andina-B": la ficha es de la compañía.
    const name = (e.nombreChile?.trim() || e.nombreLatam?.trim())?.replace(/-[AB]$/i, "") || null;
    m.set(k, { region: regionOfCountry(e.countryRisk), name, industria: e.industriaChile?.trim() || e.industriaGics?.trim() || null });
  }
  return m;
}
