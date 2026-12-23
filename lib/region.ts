import { prisma } from "@/lib/prisma";
import { normBBG } from "@/lib/bbg";
import { norm, candidateRows, SERIES_NAMES, EXTRA_TICKERS } from "@/lib/ssHomologacion";
import { loadSsUniverse } from "@/lib/ssUniverse";

// Chile vs Latam para las vistas que salen de las fichas (Last Ficha, Resumen de Resultados).
//
// La regla es empresas_industrias_v2.country_risk: "CL" → Chile; cualquier otro país (BR, MX,
// PE, CO, AR…) → Latam. Así una ficha de Ecorodovias (ECOR3 BZ) cae sola en Latam, y LATAM
// Airlines (LTM CI, country_risk CL) se queda en Chile. Un ticker que no está en la maestra
// no puede tener ficha (FK), pero por las dudas va a Chile, que es donde se veía antes.
//
// Excepción: una compañía no chilena que está en Stock Selection (Nubank, Mercado Libre) se ve
// en LAS DOS: sigue en Latam y además aparece en Chile, adonde apunta el link de su fila.
// `region` es siempre la de su país; `regions`, dónde se muestra.

export type Region = "chile" | "latam";

export const parseRegion = (v: string | null | undefined): Region => (v === "latam" ? "latam" : "chile");

export const regionOfCountry = (countryRisk: string | null | undefined): Region =>
  !countryRisk || countryRisk.trim().toUpperCase() === "CL" ? "chile" : "latam";

export interface MaestraInfo { region: Region; regions: Region[]; name: string | null; industria: string | null }

/** ¿La ficha se muestra en esta región? Un ticker fuera de la maestra va a Chile. */
export const showsIn = (info: MaestraInfo | undefined, region: Region): boolean =>
  (info?.regions ?? ["chile"]).includes(region);

type EmpRow = { tickerBloomberg: string | null; nombreChile: string | null; nombreLatam: string | null };

/** Tickers (normBBG) de las compañías visibles de Stock Selection, con la homologación de la vista. */
async function loadSsTickers(emp: EmpRow[]): Promise<Set<string>> {
  const [universe, hiddenRows] = await Promise.all([
    loadSsUniverse(),
    prisma.stockSelectionHidden.findMany({ select: { company: true } }).catch(() => []),
  ]);
  const hidden = new Set(hiddenRows.map((h) => norm(h.company)));
  const byName = new Map<string, EmpRow[]>();
  for (const e of emp) for (const k of new Set([norm(e.nombreLatam), norm(e.nombreChile)])) {
    if (k) byName.set(k, [...(byName.get(k) ?? []), e]);
  }
  const out = new Set<string>();
  const put = (t: string | null | undefined) => { const k = normBBG(t); if (k) out.add(k); };
  for (const { key } of universe) {
    if (hidden.has(key)) continue;
    const sn = SERIES_NAMES[key];
    for (const e of candidateRows(byName, key) ?? []) put(e.tickerBloomberg);
    if (sn) for (const s of [sn.A, sn.B]) put(byName.get(s)?.[0]?.tickerBloomberg);
    for (const t of EXTRA_TICKERS[key] ?? []) put(t);
  }
  return out;
}

/** normBBG(ticker) → región, nombre (sin sufijo de serie) e industria, desde la maestra. */
export async function loadMaestraByTicker(): Promise<Map<string, MaestraInfo>> {
  const emp = await prisma.empresasIndustriasV2.findMany({
    select: { tickerBloomberg: true, countryRisk: true, nombreChile: true, nombreLatam: true, industriaChile: true, industriaGics: true },
  });
  const ssTickers = await loadSsTickers(emp);
  const m = new Map<string, MaestraInfo>();
  for (const e of emp) {
    const k = normBBG(e.tickerBloomberg);
    if (!k || m.has(k)) continue;
    // nombre_chile de una serie viene como "Andina-B": la ficha es de la compañía.
    const name = (e.nombreChile?.trim() || e.nombreLatam?.trim())?.replace(/-[AB]$/i, "") || null;
    const region = regionOfCountry(e.countryRisk);
    const regions: Region[] = region === "latam" && ssTickers.has(k) ? ["chile", "latam"] : [region];
    m.set(k, { region, regions, name, industria: e.industriaChile?.trim() || e.industriaGics?.trim() || null });
  }
  return m;
}
