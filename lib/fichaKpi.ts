// Marcadores en el nombre de un KPI de la hoja "Send Ficha" (empresas y bancos).
// El nombre se guarda tal cual en ficha_kpis / bank_ficha_kpis (es la clave y la de los
// comentarios); acá se interpreta para mostrarlo.
//
//   "(_)"      → sangría, un nivel por cada "(_)" ("(_)(_)Retail" = dos niveles). No se muestra.
//   "(blank)"  → fila separadora vacía (la macro la manda con un solo valor 0, que no se usa).
//                Repetidas llegan como "(blank) (2)", "(blank) (3)"…
//   "(x)"      → formato múltiplo (10.5x). No se muestra. Manda sobre "%".
//   "%"        → formato porcentaje (valor en decimal: 0,147 = 14,7%). Sin "%" va como número.

const INDENT_RE = /\(_\)/g;
const MULT_RE = /\(x\)/gi;

export const isBlankKpi = (name: string): boolean => /^\(blank\)( \(\d+\))?$/i.test(name.trim());

/** Cantidad de "(_)" en el nombre. */
export const kpiIndent = (name: string): number => name.match(INDENT_RE)?.length ?? 0;

/** Nombre para mostrar: sin los "(_)" ni el "(x)". */
export const kpiLabel = (name: string): string =>
  name.replace(INDENT_RE, "").replace(MULT_RE, "").replace(/\s{2,}/g, " ").trim();

/** Formato del KPI según su nombre: "(x)" múltiplo, "%" porcentaje, si no número. */
export const kpiFmt = (name: string): "x" | "pct" | "dec" =>
  /\(x\)/i.test(name) ? "x" : name.includes("%") ? "pct" : "dec";
