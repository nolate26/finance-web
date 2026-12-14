/**
 * Caché en memoria del proceso para respuestas caras que sólo cambian cuando entra
 * data (POST /api/ingest o el editor de tablas del admin). Ejemplo: /api/commodities
 * leía las ~83k filas de CommodityHistorico en cada visita.
 *
 * - Vive en globalThis: en Next cada ruta puede cargar su propia copia de este
 *   módulo, y la ruta que invalida (ingest) tiene que ver el mismo Map que la que lee.
 * - Guarda la PROMESA, así que N visitas simultáneas con la caché fría hacen una sola
 *   consulta. Si falla, se descarta y la próxima visita reintenta.
 * - El TTL es sólo una red de seguridad por si la data cambia por otra vía (SQL a mano).
 */

type Entry = { at: number; value: Promise<unknown> };
const g = globalThis as unknown as { __serverCache?: Map<string, Entry> };
const store = (g.__serverCache ??= new Map<string, Entry>());

export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn();
  store.set(key, { at: Date.now(), value });
  value.catch(() => { if (store.get(key)?.value === value) store.delete(key); });
  return value;
}

/** Vacía toda la caché. Se llama después de cada escritura de datos de mercado. */
export function invalidateServerCache(): void {
  store.clear();
}

export const HOUR = 60 * 60 * 1000;
