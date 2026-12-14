// Fechas-etiqueta de las series del deep-dive (companies_to_db.py).
//
// valuation_history (semanal) y consensus_estimates / price_vs_earnings (mensual) guardan la
// ETIQUETA del período: el viernes de la semana o el fin de mes, aunque el script se corra a
// mitad de período. El último punto puede tener fecha FUTURA (el viernes o fin de mes en
// curso) con el dato del día de la corrida; cada corrida lo sobrescribe hasta que el
// período cierra (upsert en /api/ingest).

const pad = (n: number) => String(n).padStart(2, "0");

/** Hoy como 'YYYY-MM-DD' en la zona local (Chile en el navegador). */
export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** true si la etiqueta corresponde a un período que todavía no cierra (fecha > hoy). */
export function isOpenPeriod(isoDate: string, now = new Date()): boolean {
  return isoDate.slice(0, 10) > todayIso(now);
}

/** 'YYYY-MM-DD' → 'dd-mm-aaaa' sin pasar por Date (evita el corrimiento UTC → Chile). */
export function fmtIsoDay(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return `${d}-${m}-${y}`;
}

/**
 * Años de consenso vigentes: el año en curso y el siguiente según la fecha de hoy
 * (desde enero el script manda "2027" y "2028"; las filas de "2026" quedan en la base
 * pero dejan de actualizarse). Se devuelven sólo los que existen en `available`.
 * Si ninguno existe (p.ej. los primeros días de enero, antes de la primera corrida),
 * cae a los dos años más altos disponibles.
 */
export function currentConsensusYears(available: Iterable<string>, now = new Date()): string[] {
  const all = [...new Set(available)].filter((y) => /^\d{4}$/.test(y)).sort();
  const y0 = now.getFullYear();
  const wanted = new Set([String(y0), String(y0 + 1)]);
  const current = all.filter((y) => wanted.has(y));
  return current.length ? current : all.slice(-2);
}
