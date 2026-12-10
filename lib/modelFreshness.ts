// Antigüedad de una versión de modelo del analista. Lo comparten el deep-dive
// (ModelUpdateInfo, fila "Model updated") y la tabla de Analyst Estimates, para que
// "desactualizado" signifique lo mismo en las dos vistas.

/** Un modelo con más de ~3 meses sin actualizar se destaca. */
export const STALE_DAYS = 92;

/**
 * Cómo se marca un modelo desactualizado, igual en todas las vistas. El manual PATRIA no
 * tiene amarillo ni rojo: el "fondo amarillo clarito" es patria-light-orange (#FFBB8D) muy
 * diluido, y la "letra roja" es patria-pink (#F8485E), el negativo de la paleta.
 */
export const STALE_STYLE = {
  text:   "#F8485E",                    // patria-pink
  bg:     "#FFEBDC",                    // patria-light-orange ~30% sobre blanco (pill)
  cellBg: "#FFF5EE",                    // ídem ~15%, fondo de la celda completa
  border: "rgba(255,107,6,0.40)",       // patria-orange
} as const;

const DAY = 86_400_000;
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Días completos desde una fecha "YYYY-MM-DD" (o ISO) hasta hoy. */
export function ageDays(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime()) / DAY));
}

export const isStale = (iso: string, now = Date.now()) => ageDays(iso, now) > STALE_DAYS;

/** "30 nov 26" */
export function fmtDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MESES[m - 1]} ${String(y).slice(2)}`;
}

/** "hoy" · "hace 12 días" · "hace 4 meses" */
export function ageText(days: number): string {
  if (days < 1) return "hoy";
  if (days < 45) return `hace ${days} día${days === 1 ? "" : "s"}`;
  return `hace ${Math.round(days / 30.4)} meses`;
}

/** Autor de un comentario sin el dominio del email. */
export const authorOf = (email: string | null | undefined) => (email ? email.split("@")[0] : null);
