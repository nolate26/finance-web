"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw, LayoutGrid, X, Check, Plus, Save, Search, Pencil, RotateCcw, Lock, FileSpreadsheet, Printer, Maximize2, Minimize2, LineChart } from "lucide-react";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { usePhone } from "@/lib/useBreakpoint";
import SsV1PrintView, { type PrintColGroup } from "./SsV1PrintView";
import { EDIT_BG, EDIT_BORDER, GROUP_RULE, SECTION_RULE } from "./ssTokens";
import StockSelectionFreshness from "./StockSelectionFreshness";
import { downloadExcel, type SheetDef } from "@/lib/exportExcel";
import { OVERRIDE_FIELDS, PROJECTION_FIELDS, affectedCols } from "@/lib/ssOverrideFields";
import { normName, buildOrder, FIXED_KEY, type OrdenPayload } from "@/lib/chileCompanyOrder";
import type { SsV1Company, SsV1Payload, SsV1Series, IndexLevel, AggReturn } from "@/app/api/chile/stock-selection-v1/route";
import { fundTicker, indexTicker } from "@/lib/ssReturnTickers";
import type { IndexMembershipPayload } from "@/app/api/chile/index-membership/route";
import type { CarterasPayload } from "@/app/api/chile/carteras/route";
import { normBBG } from "@/lib/bbg";
import { PATRIA, FONT_SECONDARY, TEXT } from "@/lib/patriaTheme";
import { SS_DIV_YEARS } from "@/lib/ssDivYears";

// Columnas de dividendos por año (ver lib/ssDivYears): "Pol 26E" / "Yield 26E".
const yy = (y: number) => String(y).slice(2) + "E";
const divYieldKey = (y: number) => `divYield${y}`;

// Naranja para la celda editada a mano (override): EDIT_BG / EDIT_BORDER en ./ssTokens.
// Sólo la celda directa del campo, no sus derivadas — la regla vive en lib/ssOverrideFields
// (affectedCols) y la comparte la hoja imprimible, así que el PDF pinta lo mismo que la
// pantalla.

// ── Design tokens ────────────────────────────────────────────────────────────────
// Paleta sobria (grises pizarra). El único color con significado es verde/rojo en
// variaciones y retornos; el resto de la tabla es monocromo para que se lea como
// una planilla institucional y no como un semáforo.
const TEXT1 = PATRIA.darkBlue;   // Regla 4
const TEXT2 = TEXT.label;
const TEXT3 = TEXT.muted;
const BORDER = "rgba(13,13,56,0.09)";
// Divisorias estructurales (GROUP_RULE / SECTION_RULE en ./ssTokens): se ven igual en
// pantalla y en el PDF. Entre grupos de columnas, una vertical de 2px a 0.55 — la de 0.09 que
// separa filas se pierde en cuanto la tabla se llena de números. Entre secciones del
// orden, una horizontal más gruesa.
const SECTION_BORDER = `2px solid ${SECTION_RULE}`; // separador entre secciones del orden fijo
const GROUP_BORDER = `2px solid ${GROUP_RULE}`;     // separador entre grupos de columnas
const GROUP_BORDER_HEAD = "2px solid rgba(255,255,255,0.55)"; // mismo corte sobre la fila navy
// ── Chrome de la tabla — Manual de Identidad PATRIA ─────────────────────────────
const NAVY = PATRIA.darkBlue;   // Regla 1 — fila 1 del encabezado
const NAVY_BAND = PATRIA.kingBlue; // Regla 2 — banda alterna por grupo
const NAVY_TEXT = PATRIA.white;
const HEAD2_BG = "#F5F7FD";     // fila 2: etiquetas de columna sobre fondo claro
const HEAD2_BAND = "rgba(32,68,220,0.10)";
const HEAD2_TEXT = PATRIA.kingBlue; // Regla 5 — etiquetas de indicador
const INK = PATRIA.kingBlue;    // acento del chrome (botones, barras)
const SURFACE = "#F5F7FD";      // fondo de controles
const ZEBRA = "#F5F7FD";        // fila par
const BAND = "rgba(13,13,56,0.030)"; // banda alterna por grupo de columnas
const POS = PATRIA.blue;        // positivo
const NEG = PATRIA.pink;        // negativo
const NUM = PATRIA.darkBlue;    // números neutros (Regla 4)
const NM_TEXT = TEXT.disabled;  // "NM" / "—"
// Tabla de índices (sumaproducto). Los encabezados siguen las Reglas 1 y 2 igual
// que la de empresas; lo que la distingue es el tinte turquesa del cuerpo.
const IDX_HEAD = PATRIA.darkBlue;
const IDX_HEAD_BAND = PATRIA.kingBlue;
const IDX_HEAD_TEXT = PATRIA.white;
const IDX_TINT = "rgba(70,232,224,0.07)";  // fondo de la tabla de índices
const IDX_ZEBRA = "rgba(70,232,224,0.14)"; // fila alterna
// Bloque de Retornos: fuente y fecha distintas a las del precio (Bloomberg vs Yahoo en
// vivo), así que se separa con tinte propio en vez de dejarlo en el bandeado general.
const RET_TINT = "rgba(69,113,255,0.075)"; // cuerpo — dark-sky-blue al 7.5%
// Los encabezados y la columna izquierda son STICKY: si su fondo es translúcido, las filas
// se ven a través al hacer scroll. Estas son las mismas tintas ya aplanadas sobre blanco,
// para usarlas SÓLO en las celdas pegadas (el cuerpo sigue con el rgba original).
const RET_TINT_SOLID   = "#F1F4FF";  // = RET_TINT sobre blanco
const HEAD2_BAND_SOLID = "#E9ECFC";  // = HEAD2_BAND sobre blanco
const EDIT_ROW_SOLID   = "#FFF0E6";  // = rgba(255,107,6,0.10) sobre blanco
// Compañía SIN FICHA para el período n (fundamentales de la tabla vieja, o vacíos): rosa claro
// PATRIA en la columna Empresa + chip "sin ficha". Distinto a propósito del naranja de
// "editado a mano". Opaco porque la columna es sticky.
const NOFICHA_BG       = "#FFEFF3";  // = rgba(255,153,175,0.16) sobre blanco
const SIN_BLOQUE_BG    = "#FDD5DA";  // = PATRIA.pink al ~22% sobre blanco: ficha sin bloque Stock Selection
const IDX_TINT_SOLID   = "#F2FDFD";  // = IDX_TINT sobre blanco
const IDX_ZEBRA_SOLID  = "#E5FCFB";  // = IDX_ZEBRA sobre blanco
// Fondos propios: van en la misma tabla que los índices, debajo, pero con tinte azul para
// que se lean como un bloque distinto — un índice es una referencia de mercado y un fondo
// es una posición nuestra, y no conviene que se confundan de un vistazo.
const FUND_TINT        = "rgba(0,30,175,0.055)";
const FUND_ZEBRA       = "rgba(0,30,175,0.10)";
const FUND_TINT_SOLID  = "#F1F3FB";
const FUND_ZEBRA_SOLID = "#E6E9F7";
const SOLID_TINT: Record<string, string> = { "rgba(69,113,255,0.075)": RET_TINT_SOLID };
/** Tinte opaco equivalente, para fondos de celdas sticky. */
const solidTint = (c: string | undefined): string | undefined => (c ? SOLID_TINT[c] ?? c : undefined);

// Escala única de z-index de las tablas pegadas. El bug de solapamiento venía de que la
// fila 1 y la fila 2 del encabezado empataban en 30 y de fondos translúcidos.
// Todo por debajo de 50: la barra de navegación es `fixed z-50` y el encabezado de la
// tabla, que ahora se pega al viewport justo debajo de ella, no debe taparla nunca.
const Z = { corner: 40, head: 30, leftCol: 20, body: 1 } as const;
// Grupos colapsables que parten abiertos: los múltiplos clave.
const DEFAULT_OPEN_GROUPS = ["fvEbitda", "pu"];

/**
 * Offset sticky compensado por el shrink-to-fit de táctil horizontal.
 * FitTablesLandscape pone `zoom` a la tabla y publica el factor como
 * `--fit-zoom` en el wrapper: un `top: 64px` dentro de un elemento con zoom
 * 0.5 se pega a 32px de pantalla —debajo del navbar—, dividirlo lo devuelve a
 * 64. Sin zoom la variable no existe y el fallback 1 deja el valor intacto.
 */
const fitPx = (px: number) => `calc(${px}px / var(--fit-zoom, 1))`;
const RET_HEAD = PATRIA.darkSkyBlue;       // encabezado del grupo

// ── Formatters ──────────────────────────────────────────────────────────────────
// Sentinela para "no significativo": múltiplos y variaciones sobre bases ≤ 0.
const NM = Number.NEGATIVE_INFINITY;
const isNM = (v: number | null | undefined): boolean => v != null && !isFinite(v);

const fmtMn = (v: number | null | undefined): string =>
  v == null ? "—" : !isFinite(v) ? "NM" : Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1);
const fmtX = (v: number | null | undefined, decimals = 1): string =>
  v == null ? "—" : !isFinite(v) || v <= 0 ? "NM" : v.toFixed(decimals) + "x";
const fmtPrice = (v: number | null | undefined): string =>
  v == null || !isFinite(v) ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (v: number | null | undefined): { text: string; color: string } => {
  if (v == null) return { text: "—", color: NM_TEXT };
  if (!isFinite(v)) return { text: "NM", color: NM_TEXT };
  const color = v > 0.0005 ? POS : v < -0.0005 ? NEG : TEXT2;
  return { text: (v >= 0 ? "+" : "") + (v * 100).toFixed(1) + "%", color };
};
const yld = (v: number | null | undefined): string => (v == null || !isFinite(v) ? "—" : (v * 100).toFixed(1) + "%");
const roePct = (v: number | null | undefined): string =>
  v == null ? "—" : !isFinite(v) ? "NM" : (v * 100).toFixed(1) + "%";

// ── conv() ───────────────────────────────────────────────────────────────────────
export function makeConv(tc: number) {
  return (x: number | null | undefined, ccy: string | null | undefined): number | null => {
    if (x == null || !isFinite(x)) return null;
    if (ccy === "CLP") return x / tc;
    if (ccy === "USD") return x;
    return null; // moneda no soportada (ej. GBp)
  };
}
// Múltiplo (P/U, FV/EBITDA, P/BV…): sólo tiene sentido con numerador y denominador
// positivos. Con utilidad/EBITDA/patrimonio negativo → NM (y ojo: dos negativos darían
// un múltiplo positivo engañoso, por eso se chequean ambos lados).
const mult = (n: number | null, d: number | null): number | null =>
  n == null || d == null ? null : n <= 0 || d <= 0 ? NM : n / d;
// Tasa (ROE, ROIC): NM con base ≤ 0 (patrimonio / capital invertido negativo) y
// también con numerador negativo — un ROE negativo no se compara contra el resto
// de la tabla, así que se marca NM igual que los múltiplos.
const rate = (n: number | null, d: number | null): number | null =>
  n == null || d == null ? null : d <= 0 || n < 0 ? NM : n / d;
// Variación a/a: NM si la base es ≤ 0 o si el período actual es negativo.
const varOf = (cur: number | null, base: number | null): number | null =>
  cur == null || base == null ? null : base <= 0 || cur < 0 ? NM : cur / base - 1;

// Recomendación: texto coloreado (Comprar=verde, Mantener=ámbar, Vender=rojo; free-text neutro).
const REC_STYLE: Record<string, { label: string; color: string }> = {
  comprar: { label: "Comprar", color: POS },
  mantener: { label: "Mantener", color: "#FF6B06" },
  vender: { label: "Vender", color: NEG },
};
const recCell = (rec: string | null): { text: string; color: string; weight?: number } => {
  if (!rec) return { text: "—", color: TEXT3 };
  const m = REC_STYLE[rec.toLowerCase().trim()];
  return m ? { text: m.label, color: m.color, weight: 700 } : { text: rec, color: TEXT2 };
};
const fmtDate = (d: string | null): string => {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return y && m && day ? `${day}/${m}/${y.slice(2)}` : d;
};
// Modelo desactualizado: fecha (YYYY-MM-DD) anterior a hoy menos 3 meses calendario.
const STALE_MONTHS = 3;
const isStaleDate = (d: string | null): boolean => {
  if (!d) return false;
  const cut = new Date();
  cut.setMonth(cut.getMonth() - STALE_MONTHS);
  return d < cut.toISOString().slice(0, 10);
};

// El orden fijo por sector vive en lib/chileCompanyOrder.ts.


// ── Computed value bag (USD mn) ────────────────────────────────────────────────
interface Alloc {
  dn: number | null; debtN4Usd: number | null; equityNUsd: number | null; equityN4Usd: number | null;
  minorityNUsd: number | null; minorityN4Usd: number | null;
  ebitdaLtmUsd: number | null; ebitda26Usd: number | null; ebitda27Usd: number | null;
  utilLtmUsd: number | null; util26Usd: number | null; util27Usd: number | null; revLtmUsd: number | null;
  ebitLtmUsd: number | null; ebitdaN: number | null; ebitdaN4: number | null; utilidadN: number | null;
  utilidadN4: number | null;
  // Dividendo estimado por año de SS_DIV_YEARS (USD mn). Aditivo: se prorratea por serie y se
  // suma en índices y fondos; el yield sale de Σdividendos / ΣM.Cap.
  divUsd: Record<number, number | null>;
  // Sumandos APAREADOS de las variaciones de EBITDA. Un miembro entra al numerador y al
  // denominador sólo si tiene los DOS términos; si no, el crecimiento del índice saldría
  // sesgado (una compañía sumando en 27E pero no en 26E infla el numerador).
  // El % del índice es Σnum / Σden − 1: ratio de sumas, no promedio de ratios.
  ebLtmVarNum: number | null; ebLtmVarDen: number | null;   // LTM(n) vs LTM(n-4)
  eb26VarNum:  number | null; eb26VarDen:  number | null;   // 2026E vs FY2025 reportado
  eb27VarNum:  number | null; eb27VarDen:  number | null;   // 2027E vs 2026E
}

function computeV(mcap: number | null, a: Alloc): Record<string, number | null> {
  const fv = mcap != null && a.dn != null ? mcap + a.dn : null;
  const nopat = a.ebitLtmUsd != null ? a.ebitLtmUsd * (1 - 0.27) : null;
  const icN4 = a.equityN4Usd != null && a.debtN4Usd != null ? a.equityN4Usd + a.debtN4Usd + (a.minorityN4Usd ?? 0) : null;
  const icN = a.dn != null && a.equityNUsd != null ? a.dn + a.equityNUsd + (a.minorityNUsd ?? 0) : null;
  const divYields: Record<string, number | null> = {};
  for (const y of SS_DIV_YEARS) {
    const d = a.divUsd[y];
    divYields[divYieldKey(y)] = d != null && mcap != null && mcap > 0 ? d / mcap : null;
  }
  return {
    ...divYields,
    mcap, dn: a.dn, fv,
    ebitdaN4: a.ebitdaN4, ebitdaN: a.ebitdaN, ebitdaVar: varOf(a.ebitdaN, a.ebitdaN4),
    utilidadN4: a.utilidadN4, utilidadN: a.utilidadN, utilVar: varOf(a.utilidadN, a.utilidadN4),
    ebitdaLtmUsd: a.ebitdaLtmUsd, ebitda26Usd: a.ebitda26Usd, ebitda27Usd: a.ebitda27Usd,
    ebitdaLtmVar: varOf(a.ebLtmVarNum, a.ebLtmVarDen),
    ebitda26Var:  varOf(a.eb26VarNum,  a.eb26VarDen),
    ebitda27Var:  varOf(a.eb27VarNum,  a.eb27VarDen),
    fvEbitdaLtm: mult(fv, a.ebitdaLtmUsd), fvEbitda26: mult(fv, a.ebitda26Usd), fvEbitda27: mult(fv, a.ebitda27Usd),
    utilLtmUsd: a.utilLtmUsd, util26Usd: a.util26Usd, util27Usd: a.util27Usd,
    puLtm: mult(mcap, a.utilLtmUsd), pu26: mult(mcap, a.util26Usd), pu27: mult(mcap, a.util27Usd),
    pbv: mult(mcap, a.equityNUsd),
    roeLtm: rate(a.utilLtmUsd, a.equityN4Usd), roe26: rate(a.util26Usd, a.equityNUsd),
    fvs: mult(fv, a.revLtmUsd),
    roic: rate(nopat, icN4), fvic: mult(fv, icN),
  };
}

// ── Display rows ────────────────────────────────────────────────────────────────
// Exportados para SsV1PrintView / el exportador a Excel, que reusan las mismas filas y
// definiciones de columna: lo que se imprime es exactamente lo que se ve.
export interface DisplayRow {
  company: string; tickerBBG: string | null; ssCurrency: "CLP" | "USD"; industria: string | null;
  payouts: Record<number, number | null>; // payout del modelo por año de SS_DIV_YEARS, decimal 0..1
  rec: string | null;       // recomendación del header del último modelo del analista
  recDate: string | null;   // YYYY-MM-DD
  tp: number | null;        // target price, moneda del listado (sin conv)
  label: string;            // "" consolidada/single · "A"/"B" serie
  kind: "single" | "consolidated" | "series";
  seriesBBG: string | null;
  v: Record<string, number | null>;
  overrides?: string[];     // campos con override de admin (para pintar)
  retAsOf?: string | null;  // fecha del snapshot de retornos que aplicó a esta fila
  // Fuente de los datos de la compañía (ver SsV1Company): todo lo que no sea ficha / modelo
  // se marca en la columna Empresa. Opcionales: las filas agregadas (índices, fondos) no tienen.
  fundSource?: SsV1Company["fundSource"];
  ssBlock?: SsV1Company["ssBlock"];   // false = ficha sin bloque Stock Selection → fundamentales vacíos
  projSource?: SsV1Company["projSource"];
  // Destinos de los links de la columna Empresa (formato normBBG: "ANDINAB CI").
  modelTicker?: string | null;
  fichaTicker?: string | null;
}
// Unidad agregable para el sumaproducto por índice: los primitivos aditivos (Alloc en
// USD mn, dividendos incluidos) + su M.Cap. `key` = nombre normalizado (single/consol
// por nombre base; series por "nombre-a"/"nombre-b").
const RET_FIELDS = ["retMonth", "retYtd", "retYear", "ret3y", "ret5y"] as const;
interface AggUnit { alloc: Alloc; mcap: number | null }
interface UnitEntry { key: string; u: AggUnit }
export interface CompanyGroup { cons: DisplayRow; series: DisplayRow[]; units: UnitEntry[] }

// Ticker Bloomberg → unidad agregable, para cruzar las carteras (que vienen con ticker y
// nada más). El denominador del ponderador viaja acá mismo: las acciones de ESA unidad.
export interface TickerUnitRef { unitKey: string; shares: number | null; company: string; series: string }

/**
 * Índice ticker → unidad a partir de lo que la vista ya tiene resuelto.
 *
 * Una compañía de doble serie se direcciona por el ticker de CADA SERIE, nunca por el de
 * la compañía: el ticker de compañía de una dual es el de una de sus series (la
 * homologación manda andina → andina-b), así que registrarlo pisaría a esa serie y la
 * posición se cargaría contra la unidad equivocada. Verificado contra la base: con esta
 * regla los 10 tickers de serie resuelven bien y no hay una sola colisión.
 */
export function buildUnitByTicker(companies: SsV1Company[]): Map<string, TickerUnitRef> {
  const m = new Map<string, TickerUnitRef>();
  for (const c of companies) {
    const base = normName(c.company);
    if (!base) continue;
    if (c.dual) {
      for (const s of c.series) {
        const k = normBBG(s.bbg);
        if (k) m.set(k, { unitKey: `${base}-${s.label.toLowerCase()}`, shares: s.shares, company: c.company, series: s.label });
      }
    } else {
      const k = normBBG(c.series[0]?.bbg ?? c.tickerBBG);
      if (k) m.set(k, { unitKey: base, shares: c.sharesTotal, company: c.company, series: "TOTAL" });
    }
  }
  return m;
}

/**
 * Fracción de la compañía que corresponde a una serie A/B (acciones de la serie / acciones
 * totales), para repartir sus números: fundamentales y proyecciones del modelo. Las acciones
 * salen SÓLO de la ficha ("# Shares (mn) A/B") o de un override sharesA/sharesB. Sin ellas
 * → null: la serie queda vacía (no 0) hasta que el analista suba la ficha.
 */
export function seriesWeight(s: SsV1Series, c: SsV1Company): number | null {
  return s.shares != null && c.sharesTotal ? s.shares / c.sharesTotal : null;
}

export function mcapOf(s: SsV1Series, tc: number): number | null {
  if (s.price == null || s.shares == null) return null;
  const raw = s.price * s.shares;
  return s.currency === "CLP" ? raw / tc : s.currency === "USD" ? raw : null;
}

/** Aparea numerador y denominador: si falta cualquiera de los dos, el par entero queda nulo. */
function pairs(
  ltm: [number | null, number | null],
  y26: [number | null, number | null],
  y27: [number | null, number | null],
): Pick<Alloc, "ebLtmVarNum" | "ebLtmVarDen" | "eb26VarNum" | "eb26VarDen" | "eb27VarNum" | "eb27VarDen"> {
  const ok = ([n, d]: [number | null, number | null]): [number | null, number | null] =>
    n == null || d == null ? [null, null] : [n, d];
  const [a1, a2] = ok(ltm), [b1, b2] = ok(y26), [c1, c2] = ok(y27);
  return { ebLtmVarNum: a1, ebLtmVarDen: a2, eb26VarNum: b1, eb26VarDen: b2, eb27VarNum: c1, eb27VarDen: c2 };
}

function computeGroup(c: SsV1Company, tc: number): CompanyGroup {
  const conv = makeConv(tc);
  const ss = c.ssCurrency, pj = c.projCurrency;
  // Ficha SIN bloque "Stock Selection": los fundamentales de la ficha quedan vacíos (y la
  // celda Empresa en rojo, ver SIN_BLOQUE) aunque el endpoint los traiga de los estados. Las
  // acciones, el M.Cap y las proyecciones del modelo se mantienen.
  const fs = (v: number | null | undefined) => (c.ssBlock === false ? null : conv(v ?? null, ss));

  const whole: Alloc = {
    dn: fs(c.debtN), debtN4Usd: fs(c.debtN4),
    equityNUsd: fs(c.equityN), equityN4Usd: fs(c.equityN4),
    minorityNUsd: fs(c.minorityN), minorityN4Usd: fs(c.minorityN4),
    ebitdaLtmUsd: fs(c.ebitdaLtm), ebitda26Usd: conv(c.ebitda2026E, pj), ebitda27Usd: conv(c.ebitda2027E, pj),
    utilLtmUsd: fs(c.utilidadLtm), util26Usd: conv(c.utilidad2026E, pj), util27Usd: conv(c.utilidad2027E, pj),
    revLtmUsd: fs(c.revenueLtm), ebitLtmUsd: fs(c.ebitLtm),
    ebitdaN: fs(c.ebitdaN), ebitdaN4: fs(c.ebitdaN4),
    utilidadN: fs(c.utilidadN), utilidadN4: fs(c.utilidadN4),
    divUsd: Object.fromEntries(SS_DIV_YEARS.map((y) => [y, conv(c.divs?.find((d) => d.year === y)?.amount ?? null, pj)])),
    ...pairs(
      // LTM estricto (los 4 trimestres presentes) de n y de n-4. El LTM "laxo" que se
      // muestra como monto no sirve de base: compararía 9 meses contra 12.
      [fs(c.ebitdaLtm4),            fs(c.ebitdaLtmPrev)],
      // 2026E (moneda de proyecciones) contra el año calendario 2025 reportado.
      [conv(c.ebitda2026E, pj),     fs(c.ebitdaFyPrev)],
      [conv(c.ebitda2027E, pj),     conv(c.ebitda2026E, pj)],
    ),
  };
  // w = null: la serie no tiene acciones (no hay ficha con "# Shares (mn) A/B" ni override),
  // así que no se puede prorratear → celdas vacías. Antes se usaba w = 0 y la serie mostraba
  // ceros (Aguas), que parecen un dato real.
  const scaleAlloc = (w: number | null): Alloc => {
    const sc = (x: number | null) => (x == null || w == null ? null : x * w);
    const out = {} as Record<string, unknown>;
    (Object.keys(whole) as (keyof Alloc)[]).forEach((k) => {
      if (k !== "divUsd") out[k] = sc(whole[k] as number | null);
    });
    out.divUsd = Object.fromEntries(SS_DIV_YEARS.map((y) => [y, sc(whole.divUsd[y] ?? null)]));
    return out as unknown as Alloc;
  };
  const payouts: Record<number, number | null> =
    Object.fromEntries(SS_DIV_YEARS.map((y) => [y, c.divs?.find((d) => d.year === y)?.payout ?? null]));

  const seriesMcaps = c.series.map((s) => mcapOf(s, tc));
  const mcapConsol = seriesMcaps.some((m) => m != null) ? seriesMcaps.reduce((a: number, m) => a + (m ?? 0), 0) : null;

  const withPriceFields = (v: Record<string, number | null>, s: SsV1Series | null): Record<string, number | null> => ({
    ...v,
    price: s?.price ?? null,
    retMonth: s?.retMonth ?? null, retYtd: s?.retYtd ?? null, retYear: s?.retYear ?? null,
    ret3y: s?.ret3y ?? null, ret5y: s?.ret5y ?? null,
  });

  const base = normName(c.company);

  const ovr = c.overrides;
  const src = { fundSource: c.fundSource, ssBlock: c.ssBlock, projSource: c.projSource, modelTicker: c.modelTicker, fichaTicker: c.fichaTicker };
  if (!c.dual) {
    const s = c.series[0];
    const v = withPriceFields(computeV(seriesMcaps[0], whole), s);
    return {
      cons: { ...src, company: c.company, tickerBBG: c.tickerBBG, ssCurrency: ss, industria: c.industria, payouts, rec: c.rec, recDate: c.recDate, tp: c.tp, label: "", kind: "single", seriesBBG: c.tickerBBG, v, overrides: ovr, retAsOf: s?.retAsOf ?? null },
      series: [],
      units: [{ key: base, u: { alloc: whole, mcap: seriesMcaps[0] } }],
    };
  }

  // Consolidada (whole, M.Cap = Σ series)
  const consV = withPriceFields(computeV(mcapConsol, whole), null);
  const cons: DisplayRow = { ...src, company: c.company, tickerBBG: c.tickerBBG, ssCurrency: ss, industria: c.industria, payouts, rec: c.rec, recDate: c.recDate, tp: c.tp, label: "", kind: "consolidated", seriesBBG: c.tickerBBG, v: consV, overrides: ovr };

  // Series A/B (prorateadas por acciones). Cada serie es también una unidad agregable.
  const seriesUnits: UnitEntry[] = [];
  const series: DisplayRow[] = c.series.map((s, i) => {
    const w = seriesWeight(s, c);
    const sAlloc = scaleAlloc(w);
    const v = withPriceFields(computeV(seriesMcaps[i], sAlloc), s);
    seriesUnits.push({ key: `${base}-${s.label.toLowerCase()}`, u: { alloc: sAlloc, mcap: seriesMcaps[i] } });
    return { ...src, company: c.company, tickerBBG: c.tickerBBG, ssCurrency: ss, industria: c.industria, payouts, rec: s.rec ?? null, recDate: s.recDate ?? null, tp: s.tp ?? null, label: s.label, kind: "series", seriesBBG: s.bbg, v, overrides: ovr, retAsOf: s.retAsOf ?? null };
  });

  // Unidades: consolidada (por nombre base) + cada serie (nombre-a / nombre-b).
  const units: UnitEntry[] = [{ key: base, u: { alloc: whole, mcap: mcapConsol } }, ...seriesUnits];

  return { cons, series, units };
}

// ── Agregación por índice (sumaproducto) ────────────────────────────────────────
// Cada índice = "compañía consolidada" = Σ (unidad × peso) de sus miembros. Se suman
// los primitivos aditivos (Alloc, M.Cap, dividendos) y los múltiplos salen de esas sumas
// con el mismo computeV que usa cada fila. Alias sqm→soquimich para machear los nombres
// de index_membership con las unidades de Stock Selection.
const ALLOC_SUM_FIELDS: Exclude<keyof Alloc, "divUsd">[] = [
  "dn", "debtN4Usd", "equityNUsd", "equityN4Usd", "minorityNUsd", "minorityN4Usd",
  "ebitdaLtmUsd", "ebitda26Usd", "ebitda27Usd", "utilLtmUsd", "util26Usd", "util27Usd",
  "revLtmUsd", "ebitLtmUsd", "ebitdaN", "ebitdaN4", "utilidadN", "utilidadN4",
  "ebLtmVarNum", "ebLtmVarDen", "eb26VarNum", "eb26VarDen", "eb27VarNum", "eb27VarDen",
];
const emptyAlloc = (): Alloc => {
  const a = { divUsd: {} } as Alloc;
  for (const f of ALLOC_SUM_FIELDS) a[f] = null;
  return a;
};
const addAlloc = (target: Alloc, src: Alloc, w: number): void => {
  for (const f of ALLOC_SUM_FIELDS) {
    const add = src[f] != null ? (src[f] as number) * w : 0;
    if (add !== 0 || target[f] != null) target[f] = (target[f] ?? 0) + add;
  }
  // Dividendos: un 0 explícito (política 0%) también cuenta, para que un índice de puro
  // dividendo cero muestre 0% y no "—". Sin dato en ningún miembro → null.
  for (const y of SS_DIV_YEARS) {
    const d = src.divUsd[y];
    if (d != null) target.divUsd[y] = (target.divUsd[y] ?? 0) + d * w;
  }
};
const UNIT_ALIAS: Record<string, string> = { sqm: "soquimich" };
export const toUnitKey = (imCompany: string): string => {
  let k = normName(imCompany);
  for (const a in UNIT_ALIAS) if (k === a || k.startsWith(a + "-")) k = UNIT_ALIAS[a] + k.slice(a.length);
  return k;
};

/** De dónde salen los retornos de una fila agregada (índice o fondo). */
interface AggRet {
  retTicker?: string | null; // ticker del índice / cuota del fondo (null = sin ticker definido)
  retAsOf?: string | null;   // fecha de esos retornos
}
export interface IndexAggRow extends AggRet { index: string; count: number; v: Record<string, number | null> }

// Retornos de una fila agregada: los del ticker propio del índice o del fondo en Bloomberg,
// nunca el promedio ponderado de los de sus miembros (ignora flujos y rebalanceo). Sin ticker
// o sin fila en el snapshot → en blanco.
function aggReturnOf(retTicker: string | null, returns: Record<string, AggReturn> | undefined) {
  const ret = retTicker ? returns?.[retTicker] : undefined;
  const retV: Record<string, number | null> = {};
  for (const f of RET_FIELDS) retV[f] = ret?.[f] ?? null;
  return { retV, src: { retTicker, retAsOf: ret?.asOf ?? null } };
}
const aggRetTitle = (a: AggRet): string =>
  a.retAsOf ? `Retorno de ${a.retTicker} al ${fmtDate(a.retAsOf)} · Bloomberg`
  : a.retTicker ? `Sin retornos cargados para ${a.retTicker}` : "Sin ticker de retornos definido";

function computeIndexAggregates(
  membership: IndexMembershipPayload | null,
  unitMap: Map<string, AggUnit>,
  indexLevels: Record<string, IndexLevel> | undefined,
  aggReturns: Record<string, AggReturn> | undefined,
): IndexAggRow[] {
  if (!membership) return [];
  interface Acc { alloc: Alloc; mcap: number | null; count: number }
  const acc = new Map<string, Acc>();
  for (const key of Object.keys(membership.weights)) {
    let parsed: [string, string];
    try { parsed = JSON.parse(key) as [string, string]; } catch { continue; }
    const [idx, co] = parsed;
    const w = membership.weights[key];
    if (!(w > 0)) continue;
    const unit = unitMap.get(toUnitKey(co));
    if (!unit) continue;
    let a = acc.get(idx);
    if (!a) { a = { alloc: emptyAlloc(), mcap: null, count: 0 }; acc.set(idx, a); }
    addAlloc(a.alloc, unit.alloc, w);
    if (unit.mcap != null) a.mcap = (a.mcap ?? 0) + unit.mcap * w;
    a.count++;
  }
  return membership.indices.map((idx) => {
    const a = acc.get(idx);
    const lvl = indexLevels?.[idx];
    const { retV, src } = aggReturnOf(indexTicker(idx), aggReturns);
    if (!a) return { index: idx, count: 0, v: retV, ...src };
    const v = computeV(a.mcap, a.alloc); // yield = Σdividendos / ΣM.Cap (el payout no agrega)
    // Precio: nivel real del índice (sólo IPSA/IGPA lo tienen; el resto queda en blanco).
    v.price = lvl?.price ?? null;
    Object.assign(v, retV);
    return { index: idx, count: a.count, v, ...src };
  });
}

// ── Agregación por FONDO (sumaproducto por participación) ───────────────────────
// Un fondo es un índice cuyo peso, en vez de 1, es la fracción de la compañía que posee:
//
//     w = acciones en cartera / acciones de la unidad          (ambas en MILLONES)
//
// Se pondera la SERIE, no la compañía: la unidad de una serie ya viene prorrateada por
// shares_serie/sharesTotal, así que al multiplicarla por held/shares_serie el prorrateo se
// cancela y queda alloc_compañía × held/sharesTotal. El M.Cap sale precio_serie × held, que
// es el valor de mercado de la posición. Por eso el Excel trae A y B por separado.
//
// Diferencia con los índices: las métricas que dependen del EBITDA excluyen a las
// compañías que no lo reportan, con un flag 0/1 POR HORIZONTE (LTM / 26E / 27E) — una
// compañía puede tener EBITDA LTM y no tener proyección 27E. El flag se aplica a los DOS
// lados del múltiplo: si el M.Cap del numerador incluyera compañías cuyo EBITDA no está en
// el denominador, el FV/EBITDA saldría inflado. Sobre la suma de EBITDA el flag es
// indiferente (un null aporta 0 igual), así que sólo hace falta acumular M.Cap y DN aparte.
interface EbAcc { mcap: number | null; dn: number | null }
const emptyEb = (): EbAcc => ({ mcap: null, dn: null });
const addEb = (t: EbAcc, u: AggUnit, w: number, on: boolean): void => {
  if (!on) return;
  if (u.mcap != null) t.mcap = (t.mcap ?? 0) + u.mcap * w;
  if (u.alloc.dn != null) t.dn = (t.dn ?? 0) + u.alloc.dn * w;
};
const fvEb = (e: EbAcc): number | null => (e.mcap != null && e.dn != null ? e.mcap + e.dn : null);

export interface FundAggRow extends AggRet {
  fondo: string;
  count: number;    // posiciones que entraron al sumaproducto
  missing: number;  // posiciones del snapshot cuyo ticker ya no resuelve a una unidad
  v: Record<string, number | null>;
}

function computeFundAggregates(
  carteras: CarterasPayload | null,
  unitMap: Map<string, AggUnit>,
  unitByTicker: Map<string, TickerUnitRef>,
  aggReturns: Record<string, AggReturn> | undefined,
): FundAggRow[] {
  if (!carteras?.fondos.length) return [];
  interface Acc {
    alloc: Alloc; mcap: number | null; count: number; missing: number;
    ltm: EbAcc; y26: EbAcc; y27: EbAcc;
  }
  const acc = new Map<string, Acc>();
  const get = (fondo: string): Acc => {
    let a = acc.get(fondo);
    if (!a) { a = { alloc: emptyAlloc(), mcap: null, count: 0, missing: 0, ltm: emptyEb(), y26: emptyEb(), y27: emptyEb() }; acc.set(fondo, a); }
    return a;
  };

  for (const key of Object.keys(carteras.holdings)) {
    let parsed: [string, string];
    try { parsed = JSON.parse(key) as [string, string]; } catch { continue; }
    const [fondo, ticker] = parsed;
    const held = carteras.holdings[key];
    if (!(held > 0)) continue;

    const a = get(fondo);
    const ref = unitByTicker.get(ticker);
    const unit = ref ? unitMap.get(ref.unitKey) : undefined;
    // El ticker se cargó contra una unidad que hoy no existe (cambió la homologación o la
    // compañía se ocultó). Se cuenta aparte en vez de desaparecer sin dejar rastro.
    if (!ref || !unit || ref.shares == null || !(ref.shares > 0)) { a.missing++; continue; }

    const w = held / ref.shares;
    addAlloc(a.alloc, unit.alloc, w);
    if (unit.mcap != null) a.mcap = (a.mcap ?? 0) + unit.mcap * w;
    addEb(a.ltm, unit, w, unit.alloc.ebitdaLtmUsd != null);
    addEb(a.y26, unit, w, unit.alloc.ebitda26Usd  != null);
    addEb(a.y27, unit, w, unit.alloc.ebitda27Usd  != null);
    a.count++;
  }

  return carteras.fondos.map((fondo) => {
    const a = acc.get(fondo);
    const { retV, src } = aggReturnOf(fundTicker(fondo), aggReturns);
    if (!a) return { fondo, count: 0, missing: 0, v: retV, ...src };
    // payout no agrega: el yield sale de la suma de dividendos estimados sobre el M.Cap.
    const v = computeV(a.mcap, a.alloc);
    // FV/EBITDA con el subconjunto que sí reporta EBITDA en cada horizonte.
    v.fvEbitdaLtm = mult(fvEb(a.ltm), a.alloc.ebitdaLtmUsd);
    v.fvEbitda26  = mult(fvEb(a.y26), a.alloc.ebitda26Usd);
    v.fvEbitda27  = mult(fvEb(a.y27), a.alloc.ebitda27Usd);
    v.price = null; // la fila es la cartera, no la cuota: no se le pone precio
    Object.assign(v, retV);
    return { fondo, count: a.count, missing: a.missing, v, ...src };
  });
}

// Grupos de columnas de la tabla de índices: las mismas que la de empresas salvo
// Recomendación (no agrega). Los retornos los tienen los índices y fondos con ticker
// propio (lib/ssReturnTickers). Se reusan las definiciones de columnas de buildGroups.
const IDX_GROUP_IDS = ["price", "ret", "size", "ebitdaRep", "utilRep", "ebitdaUsd", "fvEbitda", "utilUsd", "pu", "otros", "div", "roicG"];
// Columnas de un grupo en la tabla agregada: TODAS (sin respetar el colapso), salvo Pol Div
// (dentro de "div", no agrega) y el bloque de EBITDA, que va como crecimiento.
const idxCols = (g: Group): ColDef[] =>
  g.id === "div"       ? g.cols.filter((c) => !c.id.startsWith("polDiv"))
  : g.id === "ebitdaUsd" ? IDX_EBITDA_VAR_COLS
  : g.cols;
// Una fila agregada (índice o fondo) con la forma de DisplayRow, para reusar los renders.
const aggRow = (name: string, v: Record<string, number | null>): DisplayRow => ({
  company: name, tickerBBG: null, ssCurrency: "USD", industria: null,
  payouts: {}, rec: null, recDate: null, tp: null, label: "", kind: "single", seriesBBG: null, v,
});

// ── Column model ─────────────────────────────────────────────────────────────────
export interface ColDef {
  id: string; label: string;
  render: (r: DisplayRow) => { text: string; color?: string; weight?: number };
  sortVal?: (r: DisplayRow) => number | string | null;
  align?: "left" | "right" | "center";
}
// tint/headBg: override del bandeado por defecto. Se usa para que el bloque de Retornos
// (Bloomberg, a una fecha distinta) no se lea como parte del de Precio (Yahoo, en vivo).
export interface Group { id: string; title: string; hint?: string; cols: ColDef[]; collapsible?: boolean; primary?: string; tint?: string; headBg?: string }
const num = (id: string) => (r: DisplayRow) => r.v[id];
// Retornos y variaciones: único lugar donde se usa color (verde/rojo). Vive acá arriba
// (y no dentro de buildGroups) porque la tabla de índices arma columnas propias con él.
const retCol = (id: string, label: string): ColDef => ({
  id, label, align: "right", sortVal: num(id),
  render: (r) => { const p = pct(r.v[id]); return { text: p.text, color: p.color, weight: 600 }; },
});

// La tabla de índices muestra CRECIMIENTO en vez de montos para el bloque de EBITDA: en un
// agregado el nivel absoluto en USD mn no dice nada (depende de cuántos miembros tenga el
// índice), la variación sí. La tabla de compañías sigue mostrando los montos.
const IDX_EBITDA_VAR_COLS: ColDef[] = [
  retCol("ebitdaLtmVar", "LTM a/a"),
  retCol("ebitda26Var",  "26E/25"),
  retCol("ebitda27Var",  "27E/26"),
];
const IDX_GROUP_TITLE: Record<string, string> = { ebitdaUsd: "EBITDA — crecimiento" };
// columnas visibles de un grupo: si es colapsable y está cerrado → solo la "primary" (o la 1ª)
const visibleCols = (g: Group, expanded: Set<string>): ColDef[] =>
  g.collapsible && !expanded.has(g.id)
    ? [g.cols.find((c) => c.id === g.primary) ?? g.cols[0]]
    : g.cols;
// Lo mismo para la tabla de índices y fondos: sigue el abrir/cerrar de la tabla de empresas
// (un grupo cerrado arriba también se cierra abajo). En el bloque de EBITDA la "primary" de
// la tabla de empresas es un monto que acá no existe: cerrado muestra el crecimiento 26E/25.
const idxVisibleCols = (g: Group, expanded: Set<string>): ColDef[] => {
  const cols = idxCols(g);
  if (!g.collapsible || expanded.has(g.id)) return cols;
  return [cols.find((c) => c.id === (g.id === "ebitdaUsd" ? "ebitda26Var" : g.primary)) ?? cols[0]];
};

// ytdN / ytdP: etiquetas del acumulado del año ("9M26" / "9M25") para EBITDA y Utilidad a/a.
function buildGroups(ytdN: string | null, ytdP: string | null, returnsAsOf: string | null): Group[] {
  const mnCol = (id: string, label: string, color = NUM): ColDef => ({
    id, label, align: "right", sortVal: num(id),
    render: (r) => ({ text: fmtMn(r.v[id]), color: r.v[id] == null || isNM(r.v[id]) ? NM_TEXT : color }),
  });
  // Múltiplos: monocromo. fmtX ya devuelve "NM" para valores no positivos.
  const xCol = (id: string, label: string, color = TEXT1, decimals = 1): ColDef => ({
    id, label, align: "right", sortVal: num(id),
    render: (r) => ({ text: fmtX(r.v[id], decimals), color: r.v[id] == null || isNM(r.v[id]) || (r.v[id] as number) <= 0 ? NM_TEXT : color }),
  });
  const pctCol = (id: string, label: string): ColDef => ({
    id, label, align: "right", sortVal: num(id),
    render: (r) => ({ text: roePct(r.v[id]), color: r.v[id] == null || isNM(r.v[id]) ? NM_TEXT : TEXT1 }),
  });

  return [
    // Precio y Retornos van SEPARADOS a propósito: no son del mismo momento ni de la
    // misma fuente. El precio es de Yahoo y se refresca al apretar "Traer precios"; los
    // retornos son el snapshot de Bloomberg cargado por script, con su propia fecha.
    { id: "price", title: "Precio", hint: "Último precio de mercado (Yahoo), en la moneda de cotización. Se actualiza al traer precios.", cols: [
      { id: "price", label: "Precio", align: "right", sortVal: num("price"), render: (r) => ({ text: fmtPrice(r.v.price), color: TEXT1, weight: 600 }) },
    ] },
    { id: "ret", title: returnsAsOf ? `Retornos · al ${fmtDate(returnsAsOf)}` : "Retornos · sin cargar",
      hint: returnsAsOf
        ? `Total return con dividendos brutos reinvertidos (Bloomberg), al ${fmtDate(returnsAsOf)} — fecha distinta a la del precio. L3Y y L5Y anualizados.`
        : "Sin snapshot cargado. Se cargan desde el script de Bloomberg vía POST /api/ingest.",
      tint: RET_TINT, headBg: RET_HEAD,
      cols: [retCol("retMonth", "Mes"), retCol("retYtd", "YTD"), retCol("retYear", "Año"), retCol("ret3y", "L3Y a."), retCol("ret5y", "L5Y a.")] },
    { id: "size", title: "Tamaño / EV", hint: "M.Cap, deuda neta y firm value — USD mn", cols: [mnCol("mcap", "M.Cap"), mnCol("dn", "DN"), mnCol("fv", "FV", TEXT1)] },
    { id: "ebitdaRep", title: `EBITDA a/a${ytdN ? ` · ${ytdN}` : ""}`, hint: `EBITDA reportado acumulado del año (YTD), ${ytdP ?? "año anterior"} → ${ytdN ?? "año actual"} — USD mn`, collapsible: true, primary: "ebitdaVar", cols: [mnCol("ebitdaN4", ytdP ?? "Ac-1"), mnCol("ebitdaN", ytdN ?? "Ac"), retCol("ebitdaVar", "Var%")] },
    { id: "utilRep", title: `Utilidad a/a${ytdN ? ` · ${ytdN}` : ""}`, hint: `Utilidad reportada acumulada del año (YTD), ${ytdP ?? "año anterior"} → ${ytdN ?? "año actual"} — USD mn`, collapsible: true, primary: "utilVar", cols: [mnCol("utilidadN4", ytdP ?? "Ac-1"), mnCol("utilidadN", ytdN ?? "Ac"), retCol("utilVar", "Var%")] },
    { id: "ebitdaUsd", title: "EBITDA", hint: "EBITDA LTM y estimado 2026E / 2027E — USD mn", collapsible: true, primary: "ebitdaLtmUsd", cols: [mnCol("ebitdaLtmUsd", "LTM"), mnCol("ebitda26Usd", "2026E"), mnCol("ebitda27Usd", "2027E")] },
    { id: "fvEbitda", title: "FV/EBITDA", collapsible: true, primary: "fvEbitda26", cols: [xCol("fvEbitdaLtm", "LTM"), xCol("fvEbitda26", "2026E"), xCol("fvEbitda27", "2027E")] },
    { id: "utilUsd", title: "Utilidad", hint: "Utilidad LTM y estimada 2026E / 2027E — USD mn", collapsible: true, primary: "utilLtmUsd", cols: [mnCol("utilLtmUsd", "LTM"), mnCol("util26Usd", "2026E"), mnCol("util27Usd", "2027E")] },
    { id: "pu", title: "P/U", collapsible: true, primary: "pu26", cols: [xCol("puLtm", "LTM"), xCol("pu26", "2026E"), xCol("pu27", "2027E")] },
    { id: "otros", title: "Otros", hint: "Otros múltiplos: P/BV · ROE · FV/S", collapsible: true, primary: "pbv", cols: [
      xCol("pbv", "P/BV", TEXT1, 2), pctCol("roeLtm", "ROE LTM"), pctCol("roe26", "ROE 26E"), xCol("fvs", "FV/S"),
    ] },
    // Un par Pol Div + Yield por año de SS_DIV_YEARS (lib/ssDivYears: el único lugar a tocar).
    { id: "div", title: "Dividendos", hint: `Política de dividendos y yield ${SS_DIV_YEARS.map(yy).join(" / ")}: cada año con su propio dividendo`,
      collapsible: true, primary: divYieldKey(SS_DIV_YEARS[0]), cols: SS_DIV_YEARS.flatMap((y): ColDef[] => [
      { id: `polDiv${y}`, label: `Pol ${yy(y)}`, align: "right", sortVal: (r) => r.payouts[y] ?? null, render: (r) => {
        const p = r.payouts[y];
        return { text: p != null ? (p * 100).toFixed(0) + "%" : "—", color: p != null ? NUM : NM_TEXT };
      } },
      { id: divYieldKey(y), label: `Yield ${yy(y)}`, align: "right", sortVal: num(divYieldKey(y)), render: (r) => ({ text: yld(r.v[divYieldKey(y)]), color: r.v[divYieldKey(y)] == null ? NM_TEXT : TEXT1, weight: 600 }) },
    ]) },
    { id: "roicG", title: "ROIC", hint: "Retorno sobre capital: ROIC LTM y FV/IC", collapsible: true, primary: "roic", cols: [
      pctCol("roic", "ROIC LTM"), xCol("fvic", "FV/IC"),
    ] },
    { id: "rec", title: "Recomendación", collapsible: true, primary: "rec", cols: [
      { id: "rec", label: "Rec.", align: "left", sortVal: (r) => r.rec, render: (r) => recCell(r.rec) },
      { id: "recDate", label: "Date", align: "center", sortVal: (r) => r.recDate, render: (r) => (
        !r.recDate ? { text: "—", color: NM_TEXT }
        : isStaleDate(r.recDate) ? { text: fmtDate(r.recDate), color: NEG, weight: 700 }
        : { text: fmtDate(r.recDate), color: TEXT2 }) },
      { id: "tp", label: "TP", align: "right", sortVal: (r) => r.tp, render: (r) => ({ text: r.tp != null ? fmtPrice(r.tp) : "—", color: r.tp != null ? TEXT1 : NM_TEXT, weight: 600 }) },
    ] },
  ];
}

// ── Teléfono vertical ─────────────────────────────────────────────────────────────
// En 390px no entran 30 columnas, y arrastrar la tabla en horizontal pierde el hilo. En
// teléfono la tabla muestra Empresa + UN grupo a la vez, elegido en un riel de chips. La
// vista por defecto es un resumen armado con las columnas que se miran primero; el resto
// de los grupos se ven completos (desplegados), uno por chip.
// Los múltiplos dependen del precio de Yahoo: sin traerlo saldrían todos "—", así que
// el resumen sin precios muestra retornos (que vienen de Bloomberg y siempre están).
type PhoneCol = { id: string; label: string };
const PHONE_SUMMARY_PRICED: PhoneCol[] = [
  { id: "retYtd", label: "YTD" }, { id: "fvEbitda26", label: "FV/EB 26E" }, { id: "pu26", label: "P/U 26E" }, { id: "rec", label: "Rec." },
];
const PHONE_SUMMARY_UNPRICED: PhoneCol[] = [
  { id: "retMonth", label: "Mes" }, { id: "retYtd", label: "YTD" }, { id: "retYear", label: "Año" }, { id: "rec", label: "Rec." },
];
// Índices y fondos: no tienen recomendación; el resumen son los múltiplos.
const PHONE_SUMMARY_IDX: PhoneCol[] = [
  { id: "mcap", label: "M.Cap" }, { id: "fvEbitda26", label: "FV/EB 26E" }, { id: "pu26", label: "P/U 26E" }, { id: divYieldKey(SS_DIV_YEARS[0]), label: `Yld ${yy(SS_DIV_YEARS[0])}` },
];
const PHONE_SUMMARY_ID = "resumen";
/** Título corto del chip: "Retornos · al 16/10/26" → "Retornos". */
const chipTitle = (g: Group) => g.title.split(" · ")[0];
function summaryGroup(groups: Group[], ids: PhoneCol[]): Group {
  const byId = new Map(groups.flatMap((g) => g.cols.map((c) => [c.id, c] as const)));
  const cols = ids.flatMap(({ id, label }) => { const c = byId.get(id); return c ? [{ ...c, label }] : []; });
  return { id: PHONE_SUMMARY_ID, title: "Resumen", cols };
}
function phoneGroups(groups: Group[], view: string, priced: boolean): Group[] {
  if (view === PHONE_SUMMARY_ID) return [summaryGroup(groups, priced ? PHONE_SUMMARY_PRICED : PHONE_SUMMARY_UNPRICED)];
  const g = groups.find((x) => x.id === view);
  return g ? [{ ...g, collapsible: false }] : [];
}
/** Lo mismo para la tabla de índices: el grupo elegido si agrega, si no el resumen
 *  (sin precios, el crecimiento de EBITDA: es lo único que no depende del precio). */
function phoneIdxGroups(idxGroups: Group[], view: string, priced: boolean): Group[] {
  const g = idxGroups.find((x) => x.id === view);
  if (g) return [g];
  const growth = idxGroups.find((x) => x.id === "ebitdaUsd");
  return !priced && growth ? [growth] : [summaryGroup(idxGroups, PHONE_SUMMARY_IDX)];
}

// ── Component ────────────────────────────────────────────────────────────────────
export default function StockSelectionV1() {
  const isPhone = usePhone();
  const [phoneView, setPhoneView] = useState(PHONE_SUMMARY_ID);
  const [data, setData] = useState<SsV1Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [pricesLoading, setPricesLoading] = useState(false);
  // TC: por defecto el FX de las fichas del trimestre elegido (data.fx); 900 sólo si no hay.
  // Una vez editado a mano, cambiar de trimestre o traer precios no lo pisa.
  const [tc, setTc] = useState(900);
  const [tcInput, setTcInput] = useState("900");
  const tcTouched = useRef(false);
  const applyFichaFx = useCallback((fx: number) => { tcTouched.current = false; setTc(fx); setTcInput(String(fx)); }, []);
  const [search, setSearch] = useState("");
  const [sector, setSector] = useState("all");
  const [sortKey, setSortKey] = useState(FIXED_KEY);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [showMethod, setShowMethod] = useState(false);   // colapsada al cargar
  const [selPeriod, setSelPeriod] = useState<string | null>(null); // "fy-q"; null = más reciente
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(DEFAULT_OPEN_GROUPS)); // grupos colapsables abiertos (los múltiplos clave parten desplegados)
  const [showIndexEditor, setShowIndexEditor] = useState(false); // editor de membresía de índices (solo admin)
  const [membership, setMembership] = useState<IndexMembershipPayload | null>(null); // matriz índice↔empresa (para el sumaproducto)
  const [carteras, setCarteras] = useState<CarterasPayload | null>(null); // posiciones de los fondos propios
  // Orden y secciones (Admin Issues → Stock Selection (Chile) →Orden y secciones). Hasta que llegue se usa la
  // semilla del código, que es el orden de siempre: la tabla nunca aparece desordenada.
  const [orden, setOrden] = useState<OrdenPayload | null>(null);
  const [editMode, setEditMode] = useState(false); // modo edición de valores (solo admin)
  const [editCompany, setEditCompany] = useState<SsV1Company | null>(null); // compañía con panel de edición abierto
  const isAdmin = useIsAdmin();
  const fixedMode = sortKey === FIXED_KEY;

  const loadMembership = useCallback(() => {
    fetch("/api/chile/index-membership")
      .then((r) => r.json())
      .then((d: IndexMembershipPayload & { error?: string }) => { if (!d.error) setMembership(d); })
      .catch(() => {/* la tabla de índices simplemente no se muestra */});
  }, []);
  useEffect(() => { loadMembership(); }, [loadMembership]);

  // Carteras: se recarga al confirmar una carga desde el panel de admin.
  const loadCarteras = useCallback(() => {
    fetch("/api/chile/carteras")
      .then((r) => r.json())
      .then((d: CarterasPayload & { error?: string }) => { if (!d.error) setCarteras(d); })
      .catch(() => {/* sin carteras cargadas la tabla simplemente no muestra fondos */});
  }, []);
  useEffect(() => { loadCarteras(); }, [loadCarteras]);

  const loadOrden = useCallback(() => {
    fetch("/api/chile/orden")
      .then((r) => r.json())
      .then((d: OrdenPayload & { error?: string }) => { if (!d.error) setOrden(d); })
      .catch(() => {/* se usa la semilla del código */});
  }, []);
  useEffect(() => { loadOrden(); }, [loadOrden]);
  const ord = useMemo(() => buildOrder(orden), [orden]);
  // Alto real de la 1ª fila del encabezado → es el `top` de la 2ª, para que ambas
  // queden fijas al hacer scroll (se mide porque depende de la fuente del navegador).
  const headRowRef = useRef<HTMLTableRowElement | null>(null);
  const [headRowH, setHeadRowH] = useState(22);
  useLayoutEffect(() => {
    const el = headRowRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeadRowH(el.getBoundingClientRect().height));
    ro.observe(el);
    setHeadRowH(el.getBoundingClientRect().height);
    return () => ro.disconnect();
  }, [loading]); // la fila recién existe cuando terminó de cargar
  // Contenedor con scroll propio de la tabla principal (ver stickTop).
  const tableWrapRef = useRef<HTMLDivElement | null>(null);

  // Igual que headRowH, pero para la tabla de índices (su encabezado tiene otro alto).
  const idxHeadRef = useRef<HTMLTableRowElement | null>(null);
  const [idxHeadTop, setIdxHeadTop] = useState(24);
  useLayoutEffect(() => {
    const el = idxHeadRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setIdxHeadTop(el.getBoundingClientRect().height));
    ro.observe(el);
    setIdxHeadTop(el.getBoundingClientRect().height);
    return () => ro.disconnect();
  }, [membership]); // se remide cuando la tabla de índices aparece
  const toggleGroup = (id: string) =>
    setExpandedGroups((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });

  const load = useCallback((withPrices: boolean, periodKey: string | null) => {
    if (withPrices) setPricesLoading(true); else setLoading(true);
    setError(false);
    const params = new URLSearchParams();
    if (withPrices) params.set("withPrices", "true");
    if (periodKey) { const [fy, q] = periodKey.split("-"); params.set("fy", fy); params.set("q", q); }
    const qs = params.toString();
    fetch(`/api/chile/stock-selection-v1${qs ? `?${qs}` : ""}`)
      .then((r) => r.json())
      .then((d: SsV1Payload & { error?: string }) => { 
        if (d.error) { setError(true); return; }
        setData(d);
        if (!tcTouched.current && d.fx) applyFichaFx(d.fx);
      })
      .catch(() => setError(true))
      .finally(() => { setLoading(false); setPricesLoading(false); });
  }, [applyFichaFx]);
  useEffect(() => { load(false, null); }, [load]);

  const changePeriod = (key: string) => { setSelPeriod(key); load(data?.withPrices ?? false, key); };

  const groupDefs = useMemo(() => buildGroups(data?.ytdLabel ?? null, data?.ytdLabelPrev ?? null, data?.returnsAsOf ?? null), [data]);
  // "Ver todo en detalle": despliega todos los grupos colapsables de una vez; el segundo
  // clic vuelve a la vista resumida de siempre (sólo los múltiplos clave abiertos).
  const collapsibleIds = useMemo(() => groupDefs.filter((g) => g.collapsible).map((g) => g.id), [groupDefs]);
  const allExpanded = collapsibleIds.length > 0 && collapsibleIds.every((id) => expandedGroups.has(id));
  const toggleAllGroups = () => setExpandedGroups(new Set(allExpanded ? DEFAULT_OPEN_GROUPS : collapsibleIds));
  const allCols = useMemo(() => groupDefs.flatMap((g) => g.cols), [groupDefs]);
  const colById = useMemo(() => new Map(allCols.map((c) => [c.id, c])), [allCols]);

  const sectors = useMemo(() => {
    const s = new Set<string>();
    for (const c of data?.companies ?? []) if (c.industria) s.add(c.industria);
    return Array.from(s).sort();
  }, [data]);

  // Se computa una sola vez el universo completo (sin filtrar); de ahí salen tanto las
  // filas mostradas (groups) como las unidades para el sumaproducto (unitMap).
  const allComputed = useMemo<CompanyGroup[]>(() => (data?.companies ?? []).map((c) => computeGroup(c, tc)), [data, tc]);
  const unitMap = useMemo(() => {
    const m = new Map<string, AggUnit>();
    for (const g of allComputed) for (const e of g.units) m.set(e.key, e.u);
    return m;
  }, [allComputed]);
  const indexAggregates = useMemo(() => computeIndexAggregates(membership, unitMap, data?.indexLevels, data?.aggReturns), [membership, unitMap, data]);
  // Fondos: mismo unitMap que los índices, así que recalculan solos al cambiar el TC, el
  // trimestre o al traer precios. No hay un segundo fetch por cada cambio de la vista.
  const unitByTicker = useMemo(() => buildUnitByTicker(data?.companies ?? []), [data]);
  const fundAggregates = useMemo(
    () => computeFundAggregates(carteras, unitMap, unitByTicker, data?.aggReturns),
    [carteras, unitMap, unitByTicker, data],
  );
  const companyByName = useMemo(() => {
    const m = new Map<string, SsV1Company>();
    for (const c of data?.companies ?? []) m.set(normName(c.company), c);
    return m;
  }, [data]);

  const groups = useMemo<CompanyGroup[]>(() => {
    let list = [...allComputed];
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((g) => g.cons.company.toLowerCase().includes(q) || (g.cons.tickerBBG ?? "").toLowerCase().includes(q));
    }
    if (sector !== "all") list = list.filter((g) => g.cons.industria === sector);
    if (sortKey === FIXED_KEY) {
      list.sort((a, b) => ord.orderIdx(a.cons.company) - ord.orderIdx(b.cons.company)); // sort estable → no listadas quedan alfabéticas
    } else {
      const col = colById.get(sortKey);
      const sv = col?.sortVal ?? ((r: DisplayRow) => r.v[sortKey] ?? null);
      list.sort((a, b) => {
        // NM (sentinela no finito) ordena junto a los vacíos: siempre al final.
        const nil = (x: number | string | null | undefined) => x == null || (typeof x === "number" && !isFinite(x));
        const av = sv(a.cons), bv = sv(b.cons);
        if (nil(av) && nil(bv)) return 0;
        if (nil(av)) return 1;
        if (nil(bv)) return -1;
        const cmp = typeof av === "string" && typeof bv === "string" ? av.localeCompare(bv) : (av as number) - (bv as number);
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return list;
  }, [allComputed, search, sector, sortKey, sortDir, colById, ord]);

  const totalRows = useMemo(() => groups.reduce((n, g) => n + 1 + g.series.length, 0), [groups]);

  // ── Impresión: reparto en dos planas ──────────────────────────────────────────
  // La plana 2 lleva además los índices y los fondos, así que a la 1 le tocan más
  // compañías: se busca el corte que deja las dos planas con filas parecidas y, con el
  // orden por sector activo, se ajusta al borde de sección más cercano para no partir un
  // bloque en dos hojas.
  const printSplit = useMemo(() => {
    const rowsOf = (g: CompanyGroup) => 1 + g.series.length;
    // Sobrecarga de la plana 2: pie de fuentes (≈2 filas) + bloque agregado con título y
    // doble encabezado (≈3 filas) si hay índices o fondos. Mismas cuentas que SsV1PrintView.
    const nAgg = indexAggregates.length + fundAggregates.length;
    const aggRows = 2 + (nAgg ? nAgg + 3 : 0);
    const target = (totalRows + aggRows) / 2;
    let cum = 0, cut = groups.length;
    for (let i = 0; i < groups.length; i++) { cum += rowsOf(groups[i]); if (cum >= target) { cut = i + 1; break; } }
    if (fixedMode && groups.length > 4) {
      // Borde de sección más cercano al corte (mirando hasta 8 grupos a cada lado).
      let best = cut, bestDist = Infinity;
      for (let i = Math.max(1, cut - 8); i <= Math.min(groups.length - 1, cut + 8); i++) {
        if (ord.sectionIdx(groups[i].cons.company) === ord.sectionIdx(groups[i - 1].cons.company)) continue;
        const d = Math.abs(i - cut);
        if (d < bestDist) { bestDist = d; best = i; }
      }
      cut = best;
    }
    return { page1: groups.slice(0, cut), page2: groups.slice(cut) };
  }, [groups, totalRows, indexAggregates, fundAggregates, fixedMode, ord]);

  const printCols = useMemo<PrintColGroup[]>(
    () => groupDefs.map((g) => ({ id: g.id, title: g.title, cols: visibleCols(g, expandedGroups), tint: g.tint })),
    [groupDefs, expandedGroups],
  );
  const printAggCols = useMemo<PrintColGroup[]>(
    () => groupDefs.filter((g) => IDX_GROUP_IDS.includes(g.id)).map((g) => ({ id: g.id, title: IDX_GROUP_TITLE[g.id] ?? g.title, cols: idxCols(g) })),
    [groupDefs],
  );
  // "1Q 2026" → "1Q26", el formato corto que se usa en los reportes.
  const periodoCorto = data?.selFy ? `${data.selQ}Q${String(data.selFy).slice(2)}` : "—";

  // ── Excel ───────────────────────────────────────────────────────────────────
  // Exporta VALORES, no textos: los % como decimales (0,05 = 5%), los múltiplos como número,
  // los montos en USD mn. "NM" y los vacíos van como texto/celda vacía. Van TODAS las
  // columnas (sin respetar el colapso): en Excel sobra espacio y ocultar es trivial.
  const exportExcel = () => {
    const cellOf = (col: ColDef, r: DisplayRow): string | number | null => {
      const raw = col.sortVal ? col.sortVal(r) : r.v[col.id] ?? null;
      if (raw == null) return null;
      if (typeof raw === "number") return isFinite(raw) ? raw : "NM";
      return raw;
    };
    const colLabel = (g: Group, c: ColDef) => (g.cols.length === 1 && g.cols[0].label === g.title ? g.title : `${g.title} · ${c.label}`);

    const headers = ["Sección", "Empresa", "Fila", "Ticker", "Moneda", ...groupDefs.flatMap((g) => g.cols.map((c) => colLabel(g, c)))];
    const rows: (string | number | null)[][] = [];
    for (const g of groups) {
      for (const r of [g.cons, ...g.series]) {
        rows.push([
          ord.sectionName(g.cons.company) ?? "",
          r.company,
          r.kind === "series" ? `Serie ${r.label}` : r.kind === "consolidated" ? "Consolidada" : "",
          r.kind === "series" ? r.seriesBBG ?? "" : r.tickerBBG ?? "",
          r.ssCurrency,
          ...groupDefs.flatMap((gd) => gd.cols.map((c) => cellOf(c, r))),
        ]);
      }
    }

    const aggDefs = groupDefs.filter((g) => IDX_GROUP_IDS.includes(g.id));
    const aggHeaders = ["Tipo", "Nombre", "Miembros", ...aggDefs.flatMap((g) => idxCols(g).map((c) => colLabel({ ...g, title: IDX_GROUP_TITLE[g.id] ?? g.title }, c)))];
    const aggRows: (string | number | null)[][] = [
      ...indexAggregates.map((a) => ["Índice", a.index, a.count, ...aggDefs.flatMap((g) => idxCols(g).map((c) => cellOf(c, aggRow(a.index, a.v))))]),
      ...fundAggregates.map((f) => ["Fondo", f.fondo, f.count, ...aggDefs.flatMap((g) => idxCols(g).map((c) => cellOf(c, aggRow(f.fondo, f.v))))]),
    ];

    const info: SheetDef = { name: "Info", headers: ["Campo", "Valor"], rows: [
      ["Fecha del cierre de la cartera", carteras?.asOf ?? "—"],
      ["Precios (total return último)", data?.returnsAsOf ?? "—"],
      ["Resultados", periodoCorto],
      ["Precios Yahoo traídos", data?.withPrices ? "sí" : "no — Precio, M.Cap y múltiplos vacíos"],
      ["TC USD/CLP", tc],
      ["Unidades", "USD millones · % en decimales (0,05 = 5%)"],
      ["Generado", new Date().toISOString().slice(0, 16).replace("T", " ")],
    ] };
    const sheets: SheetDef[] = [
      { name: "Stock Selection", headers, rows },
      { name: "Índices y fondos", headers: aggHeaders, rows: aggRows },
      info,
    ];
    void downloadExcel(sheets, `stock-selection-${periodoCorto}-${new Date().toISOString().slice(0, 10)}`);
  };

  const applyTc = () => {
    const v = parseFloat(tcInput.replace(",", "."));
    if (!isFinite(v) || v <= 0) { setTcInput(String(tc)); return; }
    if (v !== tc) { tcTouched.current = v !== data?.fx; setTc(v); }
  };
  const sortBy = (id: string) => {
    if (id === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(id); setSortDir("desc"); }
  };

  if (loading) {
    return <div className="flex items-center justify-center" style={{ padding: 60 }}>
      <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: "rgba(13,13,56,0.12)", borderTopColor: INK }} /></div>;
  }
  if (error || !data) {
    return <div style={{ textAlign: "center", padding: 40, color: TEXT3, fontSize: 13 }}>
      No se pudo cargar Stock Selection.
      <div><button onClick={() => load(false, selPeriod)} style={retryBtn}>Reintentar</button></div></div>;
  }

  const priced = data.withPrices;
  const activeKey = selPeriod ?? `${data.selFy}-${data.selQ}`; // período n activo en el selector

  // ── Metodología (una tarjeta por grupo de columnas) ──────────────────────────
  const pN = data.periodN ?? "n", pN4 = data.periodN4 ?? "n-4", ltmLbl = data.ltmLabels.join(" + ");
  const ytdN = data.ytdLabel ?? "YTD", ytdP = data.ytdLabelPrev ?? "YTD-1";
  type MethItem = { k: string; f?: string; v?: string };
  const methodology: { title: string; wide?: boolean; items: MethItem[] }[] = [
    { title: "Convenciones y fuentes", wide: true, items: [
      { k: "“NM” vs “—”", v: "“—” = dato no disponible. “NM” = no significativo: múltiplos con numerador o denominador ≤ 0 (utilidad, EBITDA, patrimonio o capital invertido negativo), ROE / ROIC negativos o sobre base ≤ 0, y variaciones a/a sobre base ≤ 0 o con período actual negativo. Las filas con NM se ordenan al final." },
      { k: "Fuentes", v: "ficha_statements (fundamentales trimestrales reportados, en millones, moneda local; macro “Send Ficha”; los bancos desde bank_ficha_statements, macro SubirFichaBanco, con Tangible Equity como patrimonio y sin EBITDA ni deuda neta) · model_headers / model_financials y bank_headers / bank_financials (proyecciones 2026E–2027E, payout, Rec y TP del modelo del analista) · empresas_industrias_v2 (homologación nombre → ticker Bloomberg / Yahoo y sector) · Yahoo Finance (precios) · ticker_return_snapshot (retornos)." },
      { k: "Transición", v: "mientras falten fichas o modelos, la compañía se marca: “sin ficha” (columna Empresa en rosa) = fundamentales vacíos para el trimestre; “sin modelo” = sin proyecciones, payout ni Rec/TP. Las acciones también salen sólo de la ficha: sin ficha no hay M.Cap ni múltiplos, y la compañía no pesa en los agregados de índices y fondos hasta que se cargue." },
      { k: "Moneda", f: "USD → USD · CLP → ÷ TC", v: "todos los montos quedan en USD millones; el TC USD/CLP parte en el FX más repetido entre las fichas en CLP del trimestre y es editable arriba. Monedas no soportadas (p. ej. GBp) → “—”." },
      { k: "Períodos", v: `n = ${pN} (último trimestre cargado) · n-4 = ${pN4} (mismo trimestre, año previo) · LTM = suma de los últimos 4 trimestres (${ltmLbl}).` },
      { k: "Series A/B", v: "cada serie usa su propio precio y nº de acciones; las filas A/B prorratean los fundamentales por su % de acciones; la consolidada usa el fundamental completo contra el M.Cap total (Σ de las series)." },
      { k: "Orden", v: "por defecto, el orden por sector que se define en Admin Issues → Stock Selection (Chile) →Orden y secciones (los bordes separan secciones; las dobles van consolidada → A → B). Clic en una columna para reordenar; “Orden por sector” vuelve al fijo. Compañías fuera del listado → al final." },
    ] },
    { title: "Precio (Yahoo, en vivo)", items: [
      { k: "Precio", v: "regularMarketPrice de Yahoo, en la moneda de cotización y con el ticker propio de cada serie. Se valida contra el último cierre: si difiere más de 15% se usa el cierre, porque en papeles sin volumen Yahoo devuelve ahí un precio indicativo irreal (AFP Capital informaba 310 contra un cierre de 247,5 tras 14 ruedas sin operar)." },
      { k: "Cuándo se actualiza", v: "al apretar “Traer precios (Yahoo)”. Es el dato del momento, y NO comparte fecha con las columnas de retorno." },
    ] },
    { title: "Retornos (Bloomberg, snapshot)", wide: true, items: [
      { k: "Fuente", v: "TOTAL RETURN GROSS DIVIDENDS calculado en Bloomberg y cargado a ticker_return_snapshot por el mismo canal que el resto de las tablas: POST /api/ingest con table “TickerReturnSnapshot”. La app NO los calcula: sólo los lee y los muestra. El cruce con cada serie es por ticker Bloomberg." },
      { k: "Fecha", v: "la que dice el encabezado del bloque (“al DD/MM/AA”). Es la fecha del último ingest, distinta a la del precio — por eso el bloque va con fondo y encabezado propios." },
      { k: "Reemplazo total", v: "cada ingest BORRA el snapshot anterior y escribe el nuevo: la tabla guarda un solo estado vigente, no historia. Un payload vacío o ilegible se rechaza sin borrar nada." },
      { k: "Mes · YTD · Año", v: "retorno total acumulado del período, tal como lo entrega Bloomberg." },
      { k: "L3Y a. · L5Y a.", f: "(actual / base)^(1/n) − 1", v: "retorno total ANUALIZADO (CAGR) a 3 y 5 años. Ojo: no es el retorno acumulado del período." },
      { k: "Por qué ya no se calculan con Yahoo", v: "la serie diaria de Yahoo para .SN inventa barras (volumen 0 y OHLC plano copiando el último cierre real: 24 de las últimas 120 en TODOS los papeles líquidos, con un bloque de 13 días hábiles seguidos) y omite sesiones (falta el 31-dic-2025, que es la base del YTD). Con esa serie, CAP daba Mes −15,7% contra −14,8% real y YTD −28,2% contra −29,0%, porque la fecha base caía sobre una barra inventada o faltante. El dato que falta no se puede reconstruir, así que se cambió la fuente." },
      { k: "Índices", v: "cada índice usa su propio ticker, del mismo snapshot: IPSA = MXIPSAGC, IGPA = MXIGPAGC, IGPA LC = MXIGPLGC, IGPA MC = MXIGPMGC, IGPA SC = MXIGPSGC, FTSE = TNOR175C. IGPA MCSC no tiene ticker definido y va en blanco." },
      { k: "Filas en blanco", v: "una serie sin fila en el snapshot muestra “—”. Suele ser un ticker Bloomberg que no homologa: la respuesta del ingest devuelve en “orphans” los tickers cargados que no existen en empresas_industrias_v2." },
    ] },
    { title: "Tamaño / EV (USD mn)", items: [
      { k: "M.Cap", f: "Precio × nº de acciones", v: "convertido a USD. Doble serie: consolidada = Σ M.Cap de cada serie." },
      { k: "DN", v: "deuda neta del período n (línea “Total Net Debt” del Balance Sheet de la ficha), → USD." },
      { k: "FV", f: "M.Cap + DN", v: "firm value (enterprise value)." },
    ] },
    { title: `EBITDA Y/Y — acumulado ${ytdP} → ${ytdN} (USD mn)`, items: [
      { k: "Ac-1 / Ac", v: `EBITDA reportado ACUMULADO del año (YTD), 1Q a ${data.selQ}Q de ${data.selFy - 1} (${ytdP}) y de ${data.selFy} (${ytdN}), convertidos a USD (÷ TC si CLP). Sale de las columnas “Acumulado n-1” / “Acumulado” de la ficha (igual que Resumen de Resultados); si no vienen, suma de los trimestres, y si falta uno, “—”.` },
      { k: "Var%", f: "Ac / Ac-1 − 1", v: "variación interanual (neutra al TC). “NM” si la base es ≤ 0 o si el período actual es negativo: el % no tiene sentido económico." },
    ] },
    { title: `Utilidad Y/Y — acumulado ${ytdP} → ${ytdN} (USD mn)`, items: [
      { k: "Ac-1 / Ac", v: `utilidad neta controladora ACUMULADA del año (YTD), 1Q a ${data.selQ}Q de ${data.selFy - 1} (${ytdP}) y de ${data.selFy} (${ytdN}), convertidas a USD (÷ TC si CLP). Sale de las columnas “Acumulado n-1” / “Acumulado” de la ficha (igual que Resumen de Resultados); si no vienen, suma de los trimestres, y si falta uno, “—”.` },
      { k: "Var%", f: "Ac / Ac-1 − 1", v: "variación interanual (neutra al TC). “NM” si la base es ≤ 0 o si el período actual es negativo: el % no tiene sentido económico." },
    ] },
    { title: "EBITDA (USD mn)", items: [
      { k: "LTM", f: "Σ EBITDA últimos 4T", v: "convertido a USD." },
      { k: "2026E / 2027E", v: "EBITDA estimado del último modelo del analista (model_financials) para ese año, llevado a millones y → USD. La escala del modelo se mide contra el año 2025 reportado (×1 o ×1000), porque la etiqueta de unidad del modelo no es confiable." },
    ] },
    { title: "FV/EBITDA", items: [
      { k: "LTM · 2026E · 2027E", f: "FV / EBITDA del período", v: "menor = más barato." },
    ] },
    { title: "Utilidad (USD mn)", items: [
      { k: "LTM", f: "Σ utilidad últimos 4T", v: "convertido a USD." },
      { k: "2026E / 2027E", v: "utilidad neta controladora estimada del modelo del analista (model_financials.net_income; en bancos bank_financials.controlling_net_income), → USD." },
    ] },
    { title: "P/U (precio / utilidad)", items: [
      { k: "LTM · 2026E · 2027E", f: "M.Cap / Utilidad del período", v: "“NM” cuando la utilidad del período es ≤ 0." },
    ] },
    { title: "Múltiplos negativos", items: [
      { k: "Criterio", v: "todo múltiplo (P/U, FV/EBITDA, P/BV, FV/S, FV/IC) exige numerador y denominador positivos. Con ambos negativos el cociente daría un múltiplo positivo engañoso, así que también se marca “NM”." },
      { k: "ROE / ROIC", v: "“NM” tanto si la base (patrimonio o capital invertido) es ≤ 0 como si el resultado es negativo: un retorno negativo sobre capital no se compara con el resto de la tabla." },
    ] },
    { title: "Otros múltiplos", items: [
      { k: "P/BV", f: "M.Cap / Patrimonio (n)", v: "precio / valor libro." },
      { k: "ROE LTM", f: "Utilidad LTM / Patrimonio (n-4)", v: "sobre patrimonio inicial." },
      { k: "ROE 26E", f: "Utilidad 2026E / Patrimonio (n)" },
      { k: "FV/S", f: "FV / Ventas LTM" },
    ] },
    { title: "Dividendos", items: [
      { k: `Pol ${SS_DIV_YEARS.map(yy).join(" · ")}`, v: "payout del modelo para ESE año, en %, sin signo (tal como lo trae el modelo del analista)." },
      { k: `Yield ${SS_DIV_YEARS.map(yy).join(" · ")}`, f: "Dividendo del año / M.Cap", v: "dividendo que el modelo proyecta para ese año (sin signo, → USD) sobre el M.Cap. Si el modelo no trae la línea de dividendos: máx(payout del año × utilidad del año anterior, 0). En índices y fondos: Σ dividendos / Σ M.Cap." },
      { k: "Años", v: "se cambian en lib/ssDivYears.ts (SS_DIV_YEARS): un par de columnas por año." },
    ] },
    { title: "ROIC — retorno sobre capital", items: [
      { k: "ROIC LTM", f: "NOPAT / Capital invertido (n-4)", v: "NOPAT = EBIT LTM × (1 − 27%). Capital invertido (n-4) = Patrimonio + Deuda neta + Interés minoritario, todo del período n-4 y en USD." },
      { k: "FV/IC", f: "FV / Capital invertido (n)", v: "Capital invertido (n) = Patrimonio + Deuda neta + Interés minoritario del período n." },
    ] },
    { title: "Recomendación", items: [
      { k: "Rec.", v: "recomendación del último modelo del analista, la misma que muestra su modelo en Deep Dive (model_headers / bank_headers.recc: Buy / Hold / Sell → Comprar / Mantener / Vender), cruzada por ticker Bloomberg. Si el modelo no trae recomendación, va vacía. En las de doble serie sólo se marca la serie que tiene modelo (Andina → serie B); la otra serie y la fila consolidada van vacías. Sin modelo: vacía." },
      { k: "Date", v: "fecha del último modelo (update_date). En rojo si tiene más de 3 meses: el analista no lo ha actualizado." },
      { k: "TP", v: "precio objetivo del último modelo, en la moneda de cotización (sin convertir por TC). En las de doble serie, en la serie que tiene modelo." },
    ] },
    { title: "Fondos — sumaproducto por participación", wide: true, items: [
      { k: "Ponderador", f: "acciones en cartera / acciones de la unidad", v: "las dos en millones. Es la fracción de la compañía que el fondo posee. Las posiciones salen de `carteras`, que se carga mes a mes desde el Excel en Admin Issues → Stock Selection (Chile) →Carteras." },
      { k: "Series A/B", v: "se pondera la SERIE, no la compañía: la unidad de una serie ya viene prorrateada por su % de acciones, así que al multiplicarla por (acciones en cartera / acciones de la serie) el prorrateo se cancela y el M.Cap queda precio de la serie × acciones en cartera, que es el valor de mercado de la posición. Por eso el Excel trae ANDINAA CI y ANDINAB CI por separado, y NO la fila madre que las suma: duplicaría la posición." },
      { k: "Cruce", v: "exclusivamente por ticker Bloomberg contra el ticker de cada serie. Un ticker que no cruza se avisa en el preview de la carga, antes de escribir; si igual queda alguno cargado que después deje de resolver, la fila del fondo lo muestra como “−N” al lado del nombre." },
      { k: "M.Cap y fundamentales", f: "Σ (valor de la unidad × ponderador)", v: "mismo motor que los índices: se suman los primitivos aditivos y los múltiplos salen de esas sumas, no del promedio de los múltiplos de cada posición." },
      { k: "FV/EBITDA", v: "excluye a las compañías que no reportan EBITDA en ESE horizonte, con un flag 0/1 independiente para LTM, 2026E y 2027E. El flag se aplica también al M.Cap y a la deuda neta del numerador: si el FV incluyera compañías cuyo EBITDA no está en el denominador, el múltiplo saldría inflado." },
      { k: "Retornos", v: "los de la cuota del fondo en Bloomberg, del mismo snapshot que las acciones: Pionero = CFIMPIO CI, MRV = CFIMRVC CI (serie A). Los fondos sin ticker de cuota definido (Orange, FIMs) van en blanco. No se ponderan los retornos de las posiciones: eso ignora flujos y rebalanceo. El precio va siempre en blanco." },
    ] },
    { title: "Cobertura del universo y datos de mercado", wide: true, items: [
      { k: "Qué empresas aparecen", v: "las de Administración → Orden y secciones (más las que tienen valores cargados a mano en el trimestre), siempre que su nombre homologue en empresas_industrias_v2 y no estén ocultas. Si el nombre no homologa, la fila no aparece: la pestaña Filas muestra cuáles y por qué." },
      { k: "Tickers corregidos (jul-2026)", v: "empresas_industrias_v2 / company_isins traían símbolos Yahoo deslistados que dejaban la fila sin precio. Corregidos y verificados contra el precio de referencia: Bicecorp → BICE.SN · Cencosud Shopping → CENCOMALLS.SN · Concha y Toro → CONCHATORO.SN · Itaú Chile → ITAUCL.SN · MultiX → MULTI-X.SN · La Polar → ABC.SN · Oro Blanco → ORO-BLANCO.SN · Clínica Las Condes → LAS-CONDES.SN · Viña Santa Rita → SANTA-RITA.SN · Potasios A/B → POTASIOS-A/B.SN · Cementos (Bío Bío) → CEM.SN." },
      { k: "Excluidas a propósito / pendientes", v: "Grupo Security: deslistada (fusión con Bicecorp, 2024). AES Andes (ex AES Gener): tiene ticker vivo (AESANDES.SN) pero le falta la fila de homologación en empresas_industrias_v2, por eso no aparece. Pampa Calichera y Nitratos: sin ticker Yahoo vivo (probablemente deslistadas / muy ilíquidas). “HF”: nombre sin identificar. Estas 5 no se muestran hasta cargar su homologación." },
      { k: "Advertencia de fuente", v: "estos tickers los escribe el proceso que puebla empresas_industrias_v2; si ese cargador no se corrige en origen, volverá a romperlos. La corrección de acá es sobre la base, no sobre el cargador." },
    ] },
  ];

  // Lo que pinta la tabla principal: todos los grupos en escritorio, uno solo en teléfono.
  const shownGroups = isPhone ? phoneGroups(groupDefs, phoneView, priced) : groupDefs;
  const colsOf = (g: Group) => (isPhone ? g.cols : visibleCols(g, expandedGroups));
  // La tabla tiene scroll propio (alto de la pantalla menos el navbar), en escritorio y en
  // teléfono: el encabezado se pega al borde superior de ESE contenedor y la columna Empresa
  // a su izquierda. Antes scrolleaba la página con el encabezado pegado bajo el navbar, y al
  // bajar el encabezado se perdía.
  const stickTop = (extra: number) => fitPx(extra);
  const leftPx  = 0;

  const renderCells = (r: DisplayRow, topBorder = false) => {
    // Sólo la celda directa del campo editado, y en las series sólo la de su clase.
    const aff = r.overrides?.length ? affectedCols(r.overrides, r.kind === "series" ? r.label : null) : null;
    return shownGroups.map((g, gIdx) =>
      colsOf(g).map((col, i) => {
        const out = col.render(r);
        const edited = aff?.has(col.id);
        return (
          <td key={col.id}
            title={g.id === "ret" && r.retAsOf ? `Retorno al ${fmtDate(r.retAsOf)} · Bloomberg` : undefined}
            style={{ padding: isPhone ? (r.kind === "series" ? "4px 6px" : "7px 6px") : r.kind === "series" ? "3px 7px" : "5px 7px", textAlign: col.align ?? "right", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", fontSize: isPhone ? (r.kind === "series" ? 11 : 12) : r.kind === "series" ? 10 : 10.5, color: out.color ?? TEXT1, fontWeight: edited ? 700 : out.weight ?? 400, borderBottom: `1px solid ${BORDER}`, borderTop: topBorder ? SECTION_BORDER : undefined, borderLeft: i === 0 ? GROUP_BORDER : "none", background: edited ? EDIT_BG : g.tint ?? (gIdx % 2 === 1 ? BAND : undefined), boxShadow: edited ? `inset 0 0 0 1px ${EDIT_BORDER}55` : undefined, whiteSpace: "nowrap" }}>
            {out.text}
          </td>
        );
      }),
    );
  };

  return (
    <div>
      {/* Alerta de frescura propia de esta vista: sus fuentes (snapshot diario de
          Bloomberg + Excel de proyecciones) no son las del resto de la plataforma. */}
      <StockSelectionFreshness />

      {/* El panel de administración (filas, tickers, orden, carteras, bitácora) se mudó
          a Admin Issues → "Stock Selection (Chile)". */}

      {/* Header / controls */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 3, height: 22, background: INK, borderRadius: 2 }} />
            <h2 style={{ fontSize: 16, fontWeight: 700, color: TEXT1, letterSpacing: "-0.02em", margin: 0 }}>Stock Selection</h2>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px", borderRadius: 6, border: `1px solid ${BORDER}`, background: SURFACE }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: TEXT2 }}>Período</span>
            <select value={activeKey} onChange={(e) => changePeriod(e.target.value)} disabled={loading || pricesLoading}
              style={{ padding: "3px 6px", fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", border: `1px solid ${BORDER}`, borderRadius: 4, background: "#fff", color: TEXT1, outline: "none", cursor: "pointer" }}>
              {data.periods.map((p) => <option key={`${p.fy}-${p.q}`} value={`${p.fy}-${p.q}`}>{p.label}</option>)}
            </select>
          </div>
          {/* Cobertura de las fuentes nuevas en el período: el resto va marcado en la tabla. */}
          <div title="Compañías con ficha cargada para este trimestre (el resto va en rosa, “sin ficha”) y con modelo del analista (el resto, “sin modelo”: sin proyecciones ni Rec)."
            style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "4px 8px", borderRadius: 6, border: `1px solid ${BORDER}`, background: SURFACE, fontSize: 11, color: TEXT2, fontVariantNumeric: "tabular-nums" }}>
            <span><b style={{ color: TEXT1 }}>Ficha</b> {data.fichaCount}/{data.companies.length}</span>
            <span><b style={{ color: TEXT1 }}>Modelo</b> {data.modelCount}/{data.companies.length}</span>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px", borderRadius: 6, border: `1px solid ${BORDER}`, background: SURFACE }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: TEXT2 }}>TC USD/CLP</span>
            <input type="text" inputMode="decimal" value={tcInput} onChange={(e) => setTcInput(e.target.value)} onBlur={applyTc}
              onKeyDown={(e) => { if (e.key === "Enter") applyTc(); }}
              style={{ width: 64, padding: "3px 6px", fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", textAlign: "right", border: `1px solid ${BORDER}`, borderRadius: 4, background: "#fff", color: TEXT1, outline: "none" }} />
            {data.fx == null ? <span style={{ fontSize: 10.5, color: TEXT3 }}>sin FX en fichas</span>
              : tc === data.fx ? <span title="El FX más repetido entre las fichas en CLP de este trimestre (celda C6 de la hoja)" style={{ fontSize: 10.5, color: TEXT3 }}>FX fichas</span>
              : <button onClick={() => applyFichaFx(data.fx!)} title="Volver al FX de las fichas de este trimestre"
                  style={{ fontSize: 10.5, fontWeight: 700, color: PATRIA.kingBlue, background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" }}>
                  volver a {data.fx.toLocaleString("en-US")}
                </button>}
          </div>
          <button onClick={() => load(true, selPeriod)} disabled={pricesLoading}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: pricesLoading ? "default" : "pointer", color: "#fff", background: INK, border: "none", opacity: pricesLoading ? 0.7 : 1 }}>
            <RefreshCw size={13} style={pricesLoading ? { animation: "spin 0.8s linear infinite" } : undefined} />
            {pricesLoading ? "Trayendo…" : priced ? "Actualizar precios" : "Traer precios (Yahoo)"}
          </button>
          {/* En teléfono no aplica: ahí la tabla muestra un grupo por vez (chips). */}
          <button onClick={toggleAllGroups} className="hide-phone"
            title={allExpanded ? "Volver a la vista resumida (sólo FV/EBITDA y P/U abiertos)" : "Desplegar todos los grupos de columnas"}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: allExpanded ? "#fff" : NAVY, background: allExpanded ? NAVY : "#fff", border: `1px solid ${NAVY}` }}>
            {allExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            {allExpanded ? "Vista resumida" : "Ver todo en detalle"}
          </button>
          {/* Exportar: Excel con valores crudos, y la hoja imprimible (legal apaisado, dos
              planas) vía el diálogo del navegador, donde "Guardar como PDF" es el PDF. */}
          <button onClick={exportExcel} disabled={pricesLoading}
            title={priced ? "Descargar la tabla completa en Excel, con los precios recién traídos" : "Descargar en Excel. Sin precios traídos, Precio / M.Cap / múltiplos van vacíos."}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: NAVY, background: "#fff", border: `1px solid ${BORDER}` }}>
            <FileSpreadsheet size={13} /> Excel
          </button>
          <button onClick={() => window.print()} disabled={pricesLoading} className="hide-phone"
            title="Hoja imprimible: legal apaisado, dos planas. En el diálogo elegí “Guardar como PDF”."
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: NAVY, background: "#fff", border: `1px solid ${BORDER}` }}>
            <Printer size={13} /> PDF
          </button>
          {isAdmin && (
            <button onClick={() => setShowIndexEditor(true)} className="hide-phone" title="Editar la pertenencia de cada empresa a los índices (admin)"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: NAVY, background: "#fff", border: `1px solid ${NAVY}` }}>
              <LayoutGrid size={13} /> Índices
            </button>
          )}
          {isAdmin && (
            <button onClick={() => setEditMode((e) => !e)} className="hide-phone" title="Editar valores de las compañías (override de admin). Clic en el nombre de una empresa para abrir su panel."
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", color: editMode ? "#fff" : EDIT_BORDER, background: editMode ? EDIT_BORDER : "#fff", border: `1px solid ${EDIT_BORDER}` }}>
              <Pencil size={13} /> {editMode ? "Editando valores" : "Editar valores"}
            </button>
          )}
        </div>
      </div>

      {isAdmin && editCompany && (
        <SsV1OverrideEditor company={editCompany} fy={data.selFy} q={data.selQ}
          onClose={() => setEditCompany(null)}
          onSaved={() => { setEditCompany(null); load(priced, selPeriod); }} />
      )}

      {isAdmin && showIndexEditor && <IndexMembershipEditor onClose={() => setShowIndexEditor(false)} onSaved={loadMembership} />}

      {/* Hoja imprimible: invisible en pantalla, es lo único que sale en @media print. */}
      <SsV1PrintView
        meta={{ cartera: carteras?.asOf ?? null, precios: data.returnsAsOf, periodo: periodoCorto, tc }}
        cols={printCols}
        page1={printSplit.page1}
        page2={printSplit.page2}
        sectionIdx={ord.sectionIdx}
        fixedMode={fixedMode}
        aggCols={printAggCols}
        indices={indexAggregates}
        fondos={fundAggregates}
        aggRow={aggRow}
      />

      {/* Filtros */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar empresa / ticker…"
          style={{ flex: "1 1 200px", minWidth: 160, padding: "7px 12px", borderRadius: 6, background: SURFACE, border: `1px solid ${BORDER}`, color: TEXT1, fontSize: 13, outline: "none" }} />
        <select value={sector} onChange={(e) => setSector(e.target.value)}
          style={{ padding: "7px 12px", borderRadius: 6, background: SURFACE, border: `1px solid ${BORDER}`, color: sector === "all" ? TEXT2 : TEXT1, fontSize: 13, cursor: "pointer", outline: "none", minWidth: 160 }}>
          <option value="all">Todas las industrias</option>
          {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <button onClick={() => setSortKey(FIXED_KEY)} title="Volver al orden fijo por sector"
          style={{ padding: "7px 12px", borderRadius: 6, border: `1px solid ${fixedMode ? "rgba(13,13,56,0.30)" : BORDER}`, background: fixedMode ? "rgba(13,13,56,0.06)" : SURFACE, color: fixedMode ? TEXT1 : TEXT2, fontSize: 12, fontWeight: 600, cursor: "pointer", outline: "none", whiteSpace: "nowrap" }}>
          Orden por sector
        </button>
        <span style={{ fontSize: 11, color: TEXT3, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{groups.length} empresas · {totalRows} filas</span>
      </div>

      {!priced && (
        <div className="hide-phone" style={{ fontSize: 11.5, color: TEXT2, marginBottom: 10 }}>
          Apretá <strong>Traer precios (Yahoo)</strong> para llenar Precio, M.Cap, FV y los múltiplos que dependen del precio (incluye precios por serie A/B). Los retornos ya están cargados: no dependen de Yahoo.
        </div>
      )}

      {/* Precio y retornos son de fuentes y momentos distintos: se dice explícito, porque
          leer la fila de corrido invita a suponer que son del mismo día. */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 10.5, marginBottom: 6 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: TEXT2, fontWeight: 600 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: NAVY, display: "inline-block" }} />
          Precio · Yahoo {priced ? "en vivo" : "(sin traer)"}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: data.returnsAsOf ? TEXT2 : NEG, fontWeight: 600 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: RET_HEAD, display: "inline-block" }} />
          {data.returnsAsOf
            ? <>Retornos · Bloomberg al {fmtDate(data.returnsAsOf)} <span style={{ color: TEXT3, fontWeight: 400 }}>({data.returnsMatched} de {totalRows} filas{data.returnsSource ? ` · ${data.returnsSource}` : ""})</span></>
            : <>Retornos sin cargar — falta correr el ingest de <code style={{ fontFamily: FONT_SECONDARY }}>TickerReturnSnapshot</code></>}
        </span>
      </div>

      <div className="phone-only" style={{ fontSize: 10.5, color: TEXT3, marginBottom: 6 }}>
        Montos en USD mn · L3Y/L5Y anualizados · NM = no significativo
      </div>
      <div className="hide-phone" style={{ fontSize: 10.5, color: TEXT3, marginBottom: 6 }}>
        Montos en USD mn (÷ TC si es CLP) · Retornos = total return con dividendos brutos; <strong style={{ color: TEXT2 }}>L3Y y L5Y anualizados</strong> · <strong style={{ color: TEXT2 }}>NM</strong> = no significativo · Los grupos con <span style={{ color: TEXT2, fontWeight: 700 }}>▸</span> muestran 1 columna — clic en el encabezado para desplegar el resto.
      </div>

      {/* Tabla — SIN alto acotado ni scroll propio: se extiende hacia abajo todo lo que
          necesite y scrollea la página. El encabezado (2 filas) se pega al viewport justo
          debajo de la barra de navegación, y la columna Empresa al borde izquierdo de la
          tabla. Antes el contenedor estaba limitado a calc(100vh − 160px) con scroll
          interno, y con ~120 filas se veía como una ventanita corta dentro de la página.
          El costo: `overflow` tiene que ser visible (un scroll container captura el sticky
          y el encabezado se iría con la página). Para que con todos los grupos abiertos no
          sobresalga a la derecha, el contenedor es `.fit-desktop`: FitTablesLandscape la
          achica hasta que entra (piso 0.6; por debajo sí scrollea la página). */}
      {/* Teléfono: riel de chips que elige el grupo de columnas visible. */}
      {isPhone && (
        <div className="tab-rail" style={{ display: "flex", gap: 6, marginBottom: 8, paddingBottom: 2 }}>
          {[{ id: PHONE_SUMMARY_ID, label: "Resumen" }, ...groupDefs.map((g) => ({ id: g.id, label: chipTitle(g) }))].map((c) => {
            const on = phoneView === c.id;
            return (
              <button key={c.id} onClick={() => setPhoneView(c.id)} className="keep-dense"
                style={{ padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer", border: `1px solid ${on ? INK : BORDER}`, background: on ? INK : "#fff", color: on ? "#fff" : TEXT2 }}>
                {c.label}
              </button>
            );
          })}
        </div>
      )}
      {/* fit-desktop: con "Ver todo en detalle" (o varios grupos abiertos) la tabla se achica
          para entrar en el ancho de la página en vez de quedar cortada. Los `top`/`left`
          sticky ya compensan el zoom con --fit-zoom. */}
      <div ref={tableWrapRef} className={isPhone ? "no-fit" : "fit-width fit-desktop"}
        style={{ overflow: "auto", maxHeight: isPhone ? "calc(100dvh - 120px)" : "calc(100dvh - var(--nav-h, 64px) - 24px)", overscrollBehavior: "contain", border: "1px solid rgba(13,13,56,0.18)", borderRadius: 8, background: "#fff" }}>
        <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 11, width: "100%" }}>
          <thead>
            <tr ref={headRowRef} style={isPhone ? { display: "none" } : undefined}>
              {!isPhone && <th style={{ ...stickyTh, left: fitPx(leftPx), top: stickTop(0), zIndex: Z.corner }} rowSpan={2}>Empresa</th>}
              {shownGroups.map((g, gIdx) => {
                const open = !g.collapsible || expandedGroups.has(g.id);
                return (
                  <th key={g.id} colSpan={colsOf(g).length}
                    onClick={() => g.collapsible && toggleGroup(g.id)}
                    title={[g.hint, g.collapsible ? (open ? "Clic para contraer" : "Clic para desplegar") : null].filter(Boolean).join(" · ") || undefined}
                    style={{ position: "sticky", top: stickTop(0), zIndex: Z.head, padding: "5px 7px", textAlign: "center", fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: NAVY_TEXT, borderLeft: GROUP_BORDER_HEAD, whiteSpace: "nowrap", background: g.headBg ?? (gIdx % 2 === 1 ? NAVY_BAND : NAVY), cursor: g.collapsible ? "pointer" : "default", userSelect: "none" }}>
                    {g.collapsible && <span style={{ fontSize: 8, marginRight: 3, opacity: 0.7 }}>{open ? "▾" : "▸"}</span>}
                    {g.title}
                  </th>
                );
              })}
            </tr>
            <tr>
              {isPhone && <th style={{ ...stickyTh, left: 0, top: 0, zIndex: Z.corner, verticalAlign: "bottom" }}>Empresa</th>}
              {shownGroups.map((g, gIdx) =>
                colsOf(g).map((col, i) => {
                  const active = sortKey === col.id;
                  return (
                    <th key={col.id} onClick={() => col.sortVal && sortBy(col.id)}
                      style={{ position: "sticky", top: isPhone ? 0 : stickTop(headRowH), zIndex: Z.head, padding: isPhone ? "8px 6px" : "5px 7px", textAlign: col.align ?? "right", fontSize: 9.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: active ? "#fff" : HEAD2_TEXT, borderBottom: `2px solid ${g.headBg ?? NAVY}`, borderLeft: i === 0 ? GROUP_BORDER : "none", whiteSpace: "nowrap", cursor: col.sortVal ? "pointer" : "default", userSelect: "none", background: active ? NAVY_BAND : solidTint(g.tint) ?? (gIdx % 2 === 1 ? HEAD2_BAND_SOLID : HEAD2_BG) }}>
                      {col.label}{col.sortVal && <span style={{ fontSize: 8, opacity: active ? 1 : 0.45, marginLeft: 3 }}>{active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}</span>}
                    </th>
                  );
                })
              )}
            </tr>
          </thead>
          <tbody>
            {groups.map((g, gi) => {
              const rows = [g.cons, ...g.series]; // la compañía primero; las series A/B colgando debajo
              const sectionStart = fixedMode && gi > 0 && ord.sectionIdx(g.cons.company) !== ord.sectionIdx(groups[gi - 1].cons.company);
              return rows.map((r, ri) => {
                const isSeries = r.kind === "series";
                const topBorder = sectionStart && ri === 0;
                const bg = isSeries ? "#F5F7FD" : gi % 2 === 0 ? "#fff" : ZEBRA;
                // Sin ficha para n: la celda Empresa (y la de sus series) va en rosa.
                const noFicha = r.fundSource != null && r.fundSource !== "ficha";
                // Ficha sin bloque "Stock Selection": fundamentales vacíos y la celda en rojo.
                const sinBloque = !noFicha && r.ssBlock === false;
                const srcTitle = !isSeries ? sourceTitle(r, data.periodN) : undefined;
                return (
                  <tr key={`${r.company}-${r.label || "cons"}`} style={{ background: bg }}>
                    <td onClick={editMode && !isSeries ? () => { const c = companyByName.get(normName(r.company)); if (c) setEditCompany(c); } : undefined}
                      title={editMode && !isSeries ? "Editar valores de esta compañía" : srcTitle}
                      style={{ ...stickyTd, left: fitPx(leftPx), borderTop: topBorder ? SECTION_BORDER : undefined, background: editMode && !isSeries ? EDIT_ROW_SOLID : sinBloque ? SIN_BLOQUE_BG : noFicha ? NOFICHA_BG : bg, paddingLeft: isSeries ? 18 : 8, cursor: editMode && !isSeries ? "pointer" : undefined, ...(isPhone ? { maxWidth: 132, overflow: "hidden" } : null) }}>
                      {isSeries ? (
                        <>
                          <div style={{ fontSize: 10, fontWeight: 600, color: TEXT2, whiteSpace: "nowrap" }}>
                            <span style={{ color: TEXT3 }}>↳</span> Serie {r.label}
                          </div>
                          <div style={{ fontSize: 9, color: TEXT3, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{r.seriesBBG ?? "—"}</div>
                        </>
                      ) : (
                        <>
                          <div style={{ fontSize: isPhone ? 12.5 : 11, fontWeight: 600, color: TEXT1, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 5 }}>
                            {editMode && <Pencil size={11} color={EDIT_BORDER} />}
                            {/* Nombre → modelo del analista en el deep-dive (ModelExplorer o
                                BankModelExplorer según la compañía). En modo edición el clic
                                abre el editor, así que ahí no hay link. */}
                            {editMode || !(r.modelTicker ?? r.tickerBBG) ? r.company : (
                              // Se ve como link siempre (azul + subrayado punteado), no sólo al pasar el mouse.
                              <Link href={modelHref(r)}
                                title={r.projSource === "model" ? "Abrir el modelo del analista" : "Abrir la compañía (todavía sin modelo del analista)"}
                                style={companyLink}
                                onMouseEnter={(e) => { e.currentTarget.style.textDecorationStyle = "solid"; e.currentTarget.style.color = PATRIA.blue; }}
                                onMouseLeave={(e) => { e.currentTarget.style.textDecorationStyle = "dotted"; e.currentTarget.style.color = PATRIA.kingBlue; }}>
                                {r.company}
                              </Link>
                            )}
                            {/* Mini botón "modelo" (mismo destino que el nombre), al lado del de ficha. */}
                            {!editMode && r.projSource === "model" && (
                              <Link href={modelHref(r)} title="Abrir el modelo del analista" style={miniLinkBtn}>
                                <LineChart size={10} />
                              </Link>
                            )}
                            {/* Mini botón → Chile / Last Ficha de la compañía, último trimestre. */}
                            {r.fichaTicker && !editMode && (
                              <Link href={`/chile?tab=last-ficha&ticker=${encodeURIComponent(fullBBG(r.fichaTicker))}`}
                                title="Ver su Last Ficha (último trimestre)" style={miniLinkBtn}>
                                <FileSpreadsheet size={10} />
                              </Link>
                            )}
                            {r.kind === "consolidated" && <span style={consBadge}>consol.</span>}
                            {noFicha && !isPhone && <span style={noFichaBadge}>sin ficha</span>}
                            {sinBloque && !isPhone && <span style={sinBloqueBadge}>sin bloque SS</span>}
                            {r.projSource != null && r.projSource !== "model" && !isPhone && <span style={noModelBadge}>sin modelo</span>}
                            {r.overrides?.length && !isPhone ? (
                              <span style={editedBadge} title="Celdas con valor editado a mano: overrides de esta vista y/o ediciones hechas en Proyecciones">
                                {r.overrides.length} ed.
                              </span>
                            ) : null}
                          </div>
                          <div style={{ fontSize: 9, color: TEXT3, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                            {r.tickerBBG ?? "—"}<span style={ccyBadge(r.ssCurrency)}>{r.ssCurrency}</span>
                          </div>
                        </>
                      )}
                    </td>
                    {renderCells(r, topBorder)}
                  </tr>
                );
              });
            })}
            {groups.length === 0 && (
              <tr><td colSpan={1 + shownGroups.reduce((n, g) => n + colsOf(g).length, 0)} style={{ textAlign: "center", padding: 32, color: TEXT3, fontSize: 13 }}>Sin empresas para los filtros actuales.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Sumaproducto por índice y por fondo — tabla aparte, tono teal */}
      {(indexAggregates.length > 0 || fundAggregates.length > 0) && (() => {
        const allIdxGroups = groupDefs.filter((g) => IDX_GROUP_IDS.includes(g.id));
        const idxGroupDefs = isPhone ? phoneIdxGroups(allIdxGroups, phoneView, priced) : allIdxGroups;
        // Columnas de cada grupo: en escritorio siguen el abrir/cerrar de la tabla de empresas
        // (y "Ver todo en detalle"); en teléfono, el grupo elegido en los chips va completo.
        const ic = (g: Group) => (isPhone ? idxCols(g) : idxVisibleCols(g, expandedGroups));
        // Celdas de una fila agregada. Índices y fondos comparten markup: lo único que
        // cambia es el tinte y lo que va en la columna pegada de la izquierda.
        const aggCells = (r: DisplayRow, band: string | undefined, retTitle?: string) =>
          idxGroupDefs.map((g, gi) =>
            ic(g).map((col, i) => {
              const out = col.render(r);
              return (
                <td key={col.id} title={g.id === "ret" ? retTitle : undefined} style={{ padding: "5px 7px", textAlign: col.align ?? "right", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", fontSize: 10.5, color: out.color ?? TEXT1, fontWeight: out.weight ?? 400, borderBottom: `1px solid ${IDX_HEAD}18`, borderLeft: i === 0 ? `2px solid ${IDX_HEAD}8C` : "none", background: gi % 2 === 1 ? band : undefined, whiteSpace: "nowrap" }}>
                  {out.text}
                </td>
              );
            }),
          );
        const nCols = idxGroupDefs.reduce((n, g) => n + ic(g).length, 0);
        return (
          <div style={{ marginTop: 22 }}>
            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
              <div style={{ width: 3, height: 18, background: IDX_HEAD, borderRadius: 2 }} />
              <h3 style={{ fontSize: 14, fontWeight: 700, color: IDX_HEAD, letterSpacing: "-0.01em", margin: 0 }}>
                {fundAggregates.length > 0 ? "Índices y fondos — sumaproducto" : "Índices — sumaproducto de sus miembros"}
              </h3>
              <span className="hide-phone" style={{ fontSize: 10.5, color: TEXT3 }}>
                Cada índice = Σ (M.Cap y fundamentales × peso); los múltiplos salen de esas sumas. Precio = nivel real del índice (solo IPSA/IGPA). Los retornos son los del propio índice en Bloomberg, no un promedio de sus miembros. {fundAggregates.length > 0 && "En los fondos el retorno es el de su cuota en Bloomberg (Pionero y MRV), el peso es la participación —acciones en cartera / acciones de la compañía— y el FV/EBITDA excluye a las que no reportan EBITDA en ese horizonte. "}{priced ? "" : "Traé precios para llenar."}
              </span>
            </div>
            {/* fit-desktop: con muchos grupos abiertos la tabla se achica para entrar en el
                ancho (FitTablesLandscape), en vez de quedar cortada a la derecha. */}
            <div className="fit-desktop" style={{ overflow: "auto", maxHeight: "72dvh", border: `1px solid ${IDX_HEAD}33`, borderRadius: 8, background: IDX_TINT }}>
              <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 11, width: "100%" }}>
                <thead>
                  <tr ref={idxHeadRef}>
                    <th style={{ position: "sticky", left: 0, top: 0, zIndex: Z.corner, textAlign: "left", padding: "5px 10px", background: IDX_HEAD, color: IDX_HEAD_TEXT, fontSize: 9.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", whiteSpace: "nowrap" }} rowSpan={2}>{fundAggregates.length > 0 ? "Índice / Fondo" : "Índice"}</th>
                    {idxGroupDefs.map((g, gi) => {
                      const open = !g.collapsible || expandedGroups.has(g.id);
                      const toggles = !isPhone && g.collapsible;
                      return (
                        <th key={g.id} colSpan={ic(g).length}
                          onClick={toggles ? () => toggleGroup(g.id) : undefined}
                          title={toggles ? (open ? "Clic para contraer (también en la tabla de empresas)" : "Clic para desplegar (también en la tabla de empresas)") : undefined}
                          style={{ position: "sticky", top: 0, zIndex: Z.head, padding: "5px 7px", textAlign: "center", fontSize: 9, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: IDX_HEAD_TEXT, background: gi % 2 === 1 ? IDX_HEAD_BAND : IDX_HEAD, borderLeft: GROUP_BORDER_HEAD, whiteSpace: "nowrap", cursor: toggles ? "pointer" : "default", userSelect: "none" }}>
                          {toggles && <span style={{ fontSize: 8, marginRight: 3, opacity: 0.7 }}>{open ? "▾" : "▸"}</span>}
                          {IDX_GROUP_TITLE[g.id] ?? g.title}
                        </th>
                      );
                    })}
                  </tr>
                  <tr>
                    {idxGroupDefs.map((g, gi) =>
                      ic(g).map((col, i) => (
                        <th key={col.id} style={{ position: "sticky", top: fitPx(idxHeadTop), zIndex: Z.head, padding: "4px 7px", textAlign: col.align ?? "right", fontSize: 9, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: IDX_HEAD, background: gi % 2 === 1 ? IDX_ZEBRA_SOLID : IDX_TINT_SOLID, borderBottom: `2px solid ${IDX_HEAD}`, borderLeft: i === 0 ? `2px solid ${IDX_HEAD}8C` : "none", whiteSpace: "nowrap" }}>
                          {col.label}
                        </th>
                      )),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {indexAggregates.map((agg, ri) => {
                    const bg = ri % 2 === 0 ? IDX_TINT : IDX_ZEBRA;
                    const bgSolid = ri % 2 === 0 ? IDX_TINT_SOLID : IDX_ZEBRA_SOLID;
                    return (
                      <tr key={agg.index} style={{ background: bg }}>
                        <td style={{ position: "sticky", left: 0, zIndex: Z.leftCol, background: bgSolid, padding: "5px 10px", borderRight: `1px solid ${IDX_HEAD}22`, borderBottom: `1px solid ${IDX_HEAD}18`, whiteSpace: "nowrap" }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: IDX_HEAD }}>{agg.index}</span>
                          <span style={{ fontSize: 9, color: TEXT3, marginLeft: 6, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{agg.count}</span>
                        </td>
                        {aggCells(aggRow(agg.index, agg.v), "rgba(0,30,175,0.04)", aggRetTitle(agg))}
                      </tr>
                    );
                  })}

                  {/* ── Fondos propios ─────────────────────────────────────────
                      Van al final, justo después de los índices de mercado. Mismo
                      sumaproducto, pero el peso es la participación (acciones en cartera /
                      acciones de la compañía) en vez de 1. */}
                  {fundAggregates.length > 0 && (
                    <tr>
                      <td colSpan={1 + nCols} style={{ position: "sticky", left: 0, background: FUND_ZEBRA_SOLID, padding: "4px 10px", borderTop: `2px solid ${PATRIA.blue}`, borderBottom: `1px solid ${IDX_HEAD}18`, whiteSpace: "nowrap" }}>
                        <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: PATRIA.blue }}>
                          Fondos — sumaproducto por participación
                        </span>
                        {carteras?.asOf && (
                          <span style={{ fontSize: 9, color: TEXT3, marginLeft: 8, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>
                            cartera al {fmtDate(carteras.asOf)}
                          </span>
                        )}
                      </td>
                    </tr>
                  )}
                  {fundAggregates.map((agg, ri) => {
                    const bg = ri % 2 === 0 ? FUND_TINT : FUND_ZEBRA;
                    const bgSolid = ri % 2 === 0 ? FUND_TINT_SOLID : FUND_ZEBRA_SOLID;
                    return (
                      <tr key={`fondo-${agg.fondo}`} style={{ background: bg }}>
                        <td style={{ position: "sticky", left: 0, zIndex: Z.leftCol, background: bgSolid, padding: "5px 10px", borderRight: `1px solid ${IDX_HEAD}22`, borderBottom: `1px solid ${IDX_HEAD}18`, whiteSpace: "nowrap" }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: PATRIA.blue }}>{agg.fondo}</span>
                          <span style={{ fontSize: 9, color: TEXT3, marginLeft: 6, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{agg.count}</span>
                          {/* Posiciones cargadas cuyo ticker ya no resuelve: se avisa acá
                              en vez de que la fila salga corta sin explicación. */}
                          {agg.missing > 0 && (
                            <span title={`${agg.missing} posición(es) de la cartera no cruzan con ninguna fila de la tabla`}
                              style={{ fontSize: 8.5, fontWeight: 700, color: PATRIA.orange, background: "rgba(255,107,6,0.12)", border: `1px solid ${PATRIA.orange}55`, borderRadius: 3, padding: "0 4px", marginLeft: 6 }}>
                              −{agg.missing}
                            </span>
                          )}
                        </td>
                        {aggCells(aggRow(agg.fondo, agg.v), "rgba(0,30,175,0.05)", aggRetTitle(agg))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Metodología */}
      <div style={{ marginTop: 16 }}>
        <button onClick={() => setShowMethod((s) => !s)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 6, border: `1px solid ${BORDER}`, background: SURFACE, color: TEXT1, fontSize: 12.5, fontWeight: 700, cursor: "pointer", outline: "none" }}>
          Metodología — cómo se calcula cada valor
          <span style={{ fontSize: 10, color: TEXT2 }}>{showMethod ? "▴" : "▾"}</span>
        </button>
        {showMethod && (
          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 10 }}>
            {methodology.map((sec) => (
              <div key={sec.title}
                style={{ gridColumn: sec.wide ? "1 / -1" : undefined, border: `1px solid ${BORDER}`, borderRadius: 8, padding: "11px 13px", background: SURFACE }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 7 }}>
                  <span style={{ width: 3, height: 13, borderRadius: 2, background: NAVY }} />
                  <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: NAVY }}>{sec.title}</span>
                </div>
                {sec.items.map((it, idx) => (
                  <div key={idx} style={{ fontSize: 11.5, color: TEXT2, lineHeight: 1.55, marginTop: idx === 0 ? 0 : 6 }}>
                    <span style={{ fontWeight: 700, color: TEXT1 }}>{it.k}</span>
                    {it.f && <span style={{ fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", fontSize: 10.5, color: NAVY, background: "rgba(13,13,56,0.08)", borderRadius: 3, padding: "1px 5px", margin: "0 5px", whiteSpace: "nowrap" }}>{it.f}</span>}
                    {it.v && <span>{it.f ? "" : " — "}{it.v}</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Editor de membresía de índices (solo admin) ─────────────────────────────────
// Matriz editable: columnas = fondos/índices, filas = compañías, celda = pertenece (1)
// o no (0). Los cambios se acumulan localmente y se persisten en batch con "Guardar".
// La tabla index_membership es sparse: marcar crea la fila (weight 1), desmarcar la borra.
const memberKeyC = (indexName: string, company: string) => JSON.stringify([indexName, company]);

function IndexMembershipEditor({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const [data, setData] = useState<IndexMembershipPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [orig, setOrig] = useState<Set<string>>(new Set());
  const [extraCompanies, setExtraCompanies] = useState<string[]>([]);
  const [extraIndices, setExtraIndices] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [newCompany, setNewCompany] = useState("");
  const [newIndex, setNewIndex] = useState("");

  const load = useCallback(() => {
    setLoading(true); setError(null); // savedMsg se preserva: tras guardar, load() refresca sin borrar el aviso
    fetch("/api/chile/index-membership")
      .then((r) => r.json())
      .then((d: IndexMembershipPayload & { error?: string }) => {
        if (d.error) { setError(d.error); return; }
        setData(d);
        setMembers(new Set(d.members)); setOrig(new Set(d.members));
        setExtraCompanies([]); setExtraIndices([]);
      })
      .catch(() => setError("No se pudo cargar la membresía."))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const indices = useMemo(() => [...(data?.indices ?? []), ...extraIndices], [data, extraIndices]);
  const companies = useMemo(
    () => [...(data?.companies ?? []), ...extraCompanies].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" })),
    [data, extraCompanies],
  );
  const filteredCompanies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? companies.filter((c) => c.toLowerCase().includes(q)) : companies;
  }, [companies, search]);

  const toggle = (i: string, c: string) => {
    const k = memberKeyC(i, c);
    setMembers((prev) => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });
    setSavedMsg(null);
  };

  // Diff completo (working vs original) → sólo las celdas que cambiaron.
  const changes = useMemo(() => {
    const out: { indexName: string; company: string; member: boolean }[] = [];
    for (const c of companies) for (const i of indices) {
      const k = memberKeyC(i, c), now = members.has(k), was = orig.has(k);
      if (now !== was) out.push({ indexName: i, company: c, member: now });
    }
    return out;
  }, [companies, indices, members, orig]);

  const memberCount = (i: string) => companies.reduce((n, c) => n + (members.has(memberKeyC(i, c)) ? 1 : 0), 0);

  const save = () => {
    if (!changes.length || saving) return;
    setSaving(true); setError(null); setSavedMsg(null);
    fetch("/api/chile/index-membership", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changes }),
    })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Error al guardar"); return d as { applied: number }; })
      .then((d) => { setSavedMsg(`Guardado: ${d.applied} ${d.applied === 1 ? "cambio" : "cambios"}.`); load(); onSaved?.(); })
      .catch((e: Error) => setError(e.message))
      .finally(() => setSaving(false));
  };

  const addCompany = () => {
    const c = newCompany.trim(); if (!c) return;
    const exists = companies.some((x) => x.toLowerCase() === c.toLowerCase());
    if (!exists) setExtraCompanies((p) => [...p, c]);
    setNewCompany(""); setSearch(c);
  };
  const addIndex = () => {
    const i = newIndex.trim(); if (!i) return;
    if (!indices.some((x) => x.toLowerCase() === i.toLowerCase())) setExtraIndices((p) => [...p, i]);
    setNewIndex("");
  };

  const tryClose = () => {
    if (changes.length && !window.confirm(`Hay ${changes.length} cambios sin guardar. ¿Cerrar y descartarlos?`)) return;
    onClose();
  };

  const stickyLeft: React.CSSProperties = { position: "sticky", left: 0, zIndex: 2, background: "#fff", borderRight: `1px solid ${BORDER}` };

  return (
    <div onClick={tryClose} className="modal-overlay"
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div onClick={(e) => e.stopPropagation()} className="modal-card"
        style={{ background: "#fff", borderRadius: 12, width: "min(1100px, 96vw)", maxHeight: "92dvh", display: "flex", flexDirection: "column", boxShadow: "0 12px 48px rgba(13,13,56,0.35)", overflow: "hidden" }}>
        {/* Encabezado */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "13px 16px", background: NAVY, color: NAVY_TEXT }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <LayoutGrid size={16} />
            <span style={{ fontSize: 14, fontWeight: 700 }}>Membresía de índices</span>
            <span style={{ fontSize: 11, opacity: 0.75 }}>{indices.length} fondos · {companies.length} empresas</span>
          </div>
          <button onClick={tryClose} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, border: "1px solid rgba(255,255,255,0.25)", background: "transparent", color: NAVY_TEXT, cursor: "pointer" }}>
            <X size={15} />
          </button>
        </div>

        {/* Controles */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "10px 16px", borderBottom: `1px solid ${BORDER}`, background: SURFACE }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "1 1 200px", minWidth: 160, padding: "6px 10px", borderRadius: 6, background: "#fff", border: `1px solid ${BORDER}` }}>
            <Search size={13} color={TEXT3} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar empresa…"
              style={{ border: "none", outline: "none", fontSize: 13, color: TEXT1, background: "transparent", width: "100%" }} />
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input value={newCompany} onChange={(e) => setNewCompany(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addCompany(); }} placeholder="+ empresa"
              style={{ width: 130, padding: "6px 8px", fontSize: 12, borderRadius: 6, border: `1px solid ${BORDER}`, outline: "none", color: TEXT1, background: "#fff" }} />
            <button onClick={addCompany} title="Agregar empresa (fila)" style={miniBtn}><Plus size={14} /></button>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input value={newIndex} onChange={(e) => setNewIndex(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addIndex(); }} placeholder="+ índice"
              style={{ width: 100, padding: "6px 8px", fontSize: 12, borderRadius: 6, border: `1px solid ${BORDER}`, outline: "none", color: TEXT1, background: "#fff" }} />
            <button onClick={addIndex} title="Agregar índice (columna)" style={miniBtn}><Plus size={14} /></button>
          </div>
          <div style={{ flex: 1 }} />
          {savedMsg && <span style={{ fontSize: 12, color: POS, fontWeight: 600 }}>{savedMsg}</span>}
          {error && <span style={{ fontSize: 12, color: NEG, fontWeight: 600 }}>{error}</span>}
          <span style={{ fontSize: 12, color: changes.length ? AMBER_INK : TEXT3, fontWeight: 600, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>
            {changes.length ? `${changes.length} sin guardar` : "sin cambios"}
          </span>
          <button onClick={save} disabled={!changes.length || saving}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 6, fontSize: 12.5, fontWeight: 600, border: "none", cursor: changes.length && !saving ? "pointer" : "default", color: "#fff", background: changes.length ? NAVY : "rgba(13,13,56,0.45)", opacity: saving ? 0.7 : 1 }}>
            <Save size={13} /> {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>

        {/* Matriz */}
        <div style={{ overflow: "auto", flex: 1 }}>
          {loading ? (
            <div style={{ padding: 48, textAlign: "center", color: TEXT3, fontSize: 13 }}>Cargando…</div>
          ) : !data ? (
            <div style={{ padding: 48, textAlign: "center", color: NEG, fontSize: 13 }}>{error ?? "No se pudo cargar."}</div>
          ) : (
            <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 11, width: "100%" }}>
              <thead>
                <tr>
                  <th style={{ ...stickyLeft, top: 0, zIndex: 4, textAlign: "left", padding: "7px 10px", background: NAVY, color: NAVY_TEXT, fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    Empresa
                  </th>
                  {indices.map((i) => (
                    <th key={i} title={i} style={{ position: "sticky", top: 0, zIndex: 3, padding: "7px 6px", background: NAVY, color: NAVY_TEXT, fontSize: 9.5, fontWeight: 700, textAlign: "center", whiteSpace: "nowrap", borderLeft: "1px solid rgba(255,255,255,0.12)" }}>
                      <div>{i}</div>
                      <div style={{ fontSize: 8.5, opacity: 0.6, fontWeight: 600 }}>{memberCount(i)}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredCompanies.map((c, ri) => (
                  <tr key={c} style={{ background: ri % 2 === 0 ? "#fff" : ZEBRA }}>
                    <td style={{ ...stickyLeft, background: ri % 2 === 0 ? "#fff" : ZEBRA, padding: "4px 10px", fontSize: 11, fontWeight: 600, color: TEXT1, whiteSpace: "nowrap", borderBottom: `1px solid ${BORDER}` }}>
                      {c}
                    </td>
                    {indices.map((i) => {
                      const k = memberKeyC(i, c), on = members.has(k), dirty = on !== orig.has(k);
                      return (
                        <td key={i} style={{ padding: 0, textAlign: "center", borderLeft: `1px solid ${BORDER}`, borderBottom: `1px solid ${BORDER}`, background: dirty ? "rgba(255,107,6,0.10)" : undefined }}>
                          <button onClick={() => toggle(i, c)} title={`${c} · ${i} → ${on ? "quitar" : "agregar"}`}
                            style={{ width: "100%", height: 26, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", background: "transparent", cursor: "pointer" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 17, height: 17, borderRadius: 4, border: on ? `1px solid ${NAVY}` : `1px solid ${BORDER}`, background: on ? NAVY : "#fff", color: "#fff" }}>
                              {on && <Check size={12} strokeWidth={3} />}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {filteredCompanies.length === 0 && (
                  <tr><td colSpan={1 + indices.length} style={{ padding: 28, textAlign: "center", color: TEXT3, fontSize: 13 }}>Sin empresas para “{search}”.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Pie */}
        <div style={{ padding: "8px 16px", borderTop: `1px solid ${BORDER}`, background: SURFACE, fontSize: 10.5, color: TEXT3 }}>
          Celda marcada = pertenece al índice. Los cambios (resaltados) se guardan recién al apretar <strong style={{ color: TEXT2 }}>Guardar</strong>. Marcar una empresa nueva en algún índice la crea en la tabla.
        </div>
      </div>
    </div>
  );
}

// ── Panel de edición de valores de una compañía (solo admin) ────────────────────
// Override sobre los inputs del modelo (acciones, deuda, EBITDA, …) para el período
// activo. Vacío = revertir al valor base. Al guardar, la vista recomputa y pinta de
// amarillo lo editado y lo que depende.
const curFieldValue = (co: SsV1Company, key: string): number | null => {
  if (key === "sharesTotal") return co.sharesTotal;
  if (key === "sharesA") return co.series[0]?.shares ?? null;
  if (key === "sharesB") return co.series[1]?.shares ?? null;
  return (co as unknown as Record<string, number | null>)[key] ?? null;
};
const numStr = (n: number | null | undefined): string => (n == null ? "" : String(n));

function SsV1OverrideEditor({ company, fy, q, onClose, onSaved }: { company: SsV1Company; fy: number; q: number; onClose: () => void; onSaved: () => void }) {
  const fields = useMemo(
    () => OVERRIDE_FIELDS.filter((f) => f.scope === "both" || (f.scope === "single" && !company.dual) || (f.scope === "dual" && company.dual)),
    [company],
  );
  const overridden = useMemo(() => new Set(company.overrides ?? []), [company]);
  // Valor "actual" = base salvo override; para overrideados, base viene aparte en baseValues.
  const initial = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of fields) m[f.key] = numStr(curFieldValue(company, f.key));
    return m;
  }, [fields, company]);
  const [edits, setEdits] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = useMemo(() => {
    const out: { company: string; field: string; value: number | null }[] = [];
    for (const f of fields) {
      const cur = (edits[f.key] ?? "").trim(), init = (initial[f.key] ?? "").trim();
      if (cur === init) continue;
      if (cur === "") { out.push({ company: company.company, field: f.key, value: null }); continue; }
      const v = Number(cur.replace(",", "."));
      if (Number.isFinite(v)) out.push({ company: company.company, field: f.key, value: v });
    }
    return out;
  }, [edits, initial, fields, company]);

  const save = () => {
    if (!changes.length || saving) return;
    setSaving(true); setError(null);
    fetch("/api/chile/stock-selection-v1/overrides", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fiscalYear: fy, quarter: q, changes }),
    })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Error al guardar"); return d; })
      .then(() => onSaved())
      .catch((e: Error) => { setError(e.message); setSaving(false); });
  };

  // Agrupar por f.group manteniendo el orden.
  const groupsOrder: string[] = [];
  const byGroup = new Map<string, typeof fields>();
  for (const f of fields) { if (!byGroup.has(f.group)) { byGroup.set(f.group, []); groupsOrder.push(f.group); } byGroup.get(f.group)!.push(f); }

  return (
    <div onClick={onClose} className="modal-overlay" style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(13,13,56,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div onClick={(e) => e.stopPropagation()} className="modal-card" style={{ background: "#fff", borderRadius: 12, width: "min(560px, 96vw)", maxHeight: "92dvh", display: "flex", flexDirection: "column", boxShadow: "0 12px 48px rgba(13,13,56,0.35)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "13px 16px", background: EDIT_BORDER, color: "#fff" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <Pencil size={15} />
            <span style={{ fontSize: 14, fontWeight: 700 }}>Editar valores · {company.company}</span>
            <span style={{ fontSize: 11, opacity: 0.85 }}>{fy} Q{q} · {company.ssCurrency} mn</span>
          </div>
          <button onClick={onClose} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, border: "1px solid rgba(255,255,255,0.3)", background: "transparent", color: "#fff", cursor: "pointer" }}><X size={15} /></button>
        </div>

        <div style={{ overflow: "auto", flex: 1, padding: "8px 16px 14px" }}>
          {groupsOrder.map((gname) => (
            <div key={gname} style={{ marginTop: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: TEXT2, marginBottom: 4 }}>{gname}</div>
              {byGroup.get(gname)!.map((f) => {
                const isOv = overridden.has(f.key);
                const baseVal = isOv ? company.baseValues?.[f.key] ?? null : curFieldValue(company, f.key);
                return (
                  <div key={f.key} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
                    <div style={{ flex: 1, fontSize: 12, color: TEXT1 }}>
                      {f.label}
                      <span style={{ fontSize: 10, color: TEXT3, marginLeft: 6 }}>base {baseVal == null ? "—" : baseVal.toLocaleString("en-US")}</span>
                    </div>
                    <input value={edits[f.key] ?? ""} inputMode="decimal"
                      onChange={(e) => setEdits((p) => ({ ...p, [f.key]: e.target.value }))}
                      placeholder="—"
                      style={{ width: 120, padding: "5px 8px", fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", textAlign: "right", borderRadius: 6, border: `1px solid ${isOv ? EDIT_BORDER : BORDER}`, background: isOv ? EDIT_BG : "#fff", color: TEXT1, outline: "none" }} />
                    <button onClick={() => setEdits((p) => ({ ...p, [f.key]: "" }))} title="Revertir al valor base"
                      disabled={(edits[f.key] ?? "") === ""}
                      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, borderRadius: 6, border: `1px solid ${BORDER}`, background: "#fff", color: (edits[f.key] ?? "") === "" ? TEXT3 : EDIT_BORDER, cursor: (edits[f.key] ?? "") === "" ? "default" : "pointer" }}>
                      <RotateCcw size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
          {/* Proyecciones — sólo lectura. Salen del último modelo del analista. */}
          <div style={{ marginTop: 14, border: `1px dashed ${BORDER}`, borderRadius: 8, padding: "9px 11px", background: SURFACE }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: TEXT2, marginBottom: 7 }}>
              <Lock size={11} /> Proyecciones · sólo lectura
            </div>
            {PROJECTION_FIELDS.map((f) => {
              const v = curFieldValue(company, f.key);
              return (
                <div key={f.key} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "2px 0" }}>
                  <div style={{ flex: 1, fontSize: 12, color: TEXT1 }}>{f.label}</div>
                  <div style={{ fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", color: TEXT1 }}>
                    {v == null ? "—" : v.toLocaleString("en-US")}
                  </div>
                </div>
              );
            })}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "2px 0" }}>
              <div style={{ flex: 1, fontSize: 12, color: TEXT1 }}>Moneda proyectada</div>
              <div style={{ fontSize: 12, fontFamily: FONT_SECONDARY, color: TEXT1 }}>{company.projCurrency ?? "—"}</div>
            </div>
            {SS_DIV_YEARS.map((y) => {
              const p = company.divs?.find((d) => d.year === y)?.payout ?? null;
              return (
                <div key={y} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "2px 0" }}>
                  <div style={{ flex: 1, fontSize: 12, color: TEXT1 }}>Payout {y}E</div>
                  <div style={{ fontSize: 12, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums", color: TEXT1 }}>
                    {p == null ? "—" : `${(p * 100).toFixed(0)}%`}
                  </div>
                </div>
              );
            })}
            <div style={{ fontSize: 10.5, color: TEXT3, marginTop: 8, lineHeight: 1.5 }}>
              {company.projSource === "model"
                ? <>Salen del último modelo del analista ({company.modelTicker} · {fmtDate(company.modelDate)}) y no se editan desde acá: para cambiarlos hay que subir el modelo de nuevo.</>
                : <>Esta compañía no tiene modelo del analista cargado: las proyecciones y el payout quedan vacíos.</>}
            </div>
          </div>

          <div style={{ fontSize: 10.5, color: TEXT3, marginTop: 12, lineHeight: 1.5 }}>
            Valores en la moneda reportada (millones), igual que el dato base. Vaciar un campo = revertir al valor base. Los cambios no tocan la tabla fuente; viven en una capa de overrides por período.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, padding: "10px 16px", borderTop: `1px solid ${BORDER}`, background: SURFACE }}>
          {error && <span style={{ fontSize: 12, color: NEG, fontWeight: 600, marginRight: "auto" }}>{error}</span>}
          <span style={{ fontSize: 12, color: changes.length ? EDIT_BORDER : TEXT3, fontWeight: 600, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{changes.length ? `${changes.length} sin guardar` : "sin cambios"}</span>
          <button onClick={onClose} style={{ padding: "7px 14px", borderRadius: 6, fontSize: 12.5, fontWeight: 600, border: `1px solid ${BORDER}`, background: "#fff", color: TEXT2, cursor: "pointer" }}>Cancelar</button>
          <button onClick={save} disabled={!changes.length || saving}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 16px", borderRadius: 6, fontSize: 12.5, fontWeight: 600, border: "none", cursor: changes.length && !saving ? "pointer" : "default", color: "#fff", background: changes.length ? EDIT_BORDER : "rgba(13,13,56,0.45)", opacity: saving ? 0.7 : 1 }}>
            <Save size={13} /> {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Style helpers ────────────────────────────────────────────────────────────────
const AMBER_INK = "#FF6B06"; // acento ámbar para "cambios sin guardar"
const miniBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, borderRadius: 6, border: `1px solid ${BORDER}`, background: "#fff", color: NAVY, cursor: "pointer" };
const stickyTh: React.CSSProperties = { position: "sticky", left: 0, padding: "4px 8px", textAlign: "left", fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: NAVY_TEXT, background: NAVY, borderBottom: `2px solid ${NAVY}`, borderRight: "1px solid rgba(13,13,56,0.20)", whiteSpace: "nowrap" };
// zIndex = Z.leftCol: por debajo del encabezado (Z.head), para que al scrollear las celdas
// de la columna pasen POR DEBAJO de las dos filas pegadas y no las tapen.
const stickyTd: React.CSSProperties = { position: "sticky", left: 0, zIndex: Z.leftCol, padding: "4px 8px", borderBottom: `1px solid ${BORDER}`, borderRight: "1px solid rgba(13,13,56,0.20)", verticalAlign: "middle" };
const retryBtn: React.CSSProperties = { marginTop: 10, padding: "6px 16px", borderRadius: 6, background: SURFACE, border: `1px solid ${BORDER}`, color: TEXT1, cursor: "pointer", fontSize: 13 };
// USD se marca algo más fuerte que CLP (es la excepción en un listado mayormente CLP).
const ccyBadge = (ccy: "CLP" | "USD"): React.CSSProperties => ({ marginLeft: 5, fontSize: 9, fontWeight: 700, color: ccy === "USD" ? TEXT1 : TEXT3, background: ccy === "USD" ? "rgba(13,13,56,0.09)" : "rgba(13,13,56,0.05)", borderRadius: 3, padding: "1px 4px" });
const consBadge: React.CSSProperties = { marginLeft: 6, fontSize: 8.5, fontWeight: 700, color: NAVY, background: "rgba(13,13,56,0.10)", borderRadius: 3, padding: "1px 5px", textTransform: "uppercase", letterSpacing: "0.04em" };
// Links de la columna Empresa: los tickers de ficha/modelo vienen como normBBG ("ANDINAB
// CI"); el deep-dive y Last Ficha buscan el ticker completo ("ANDINAB CI EQUITY").
const fullBBG = (t: string) => (/\bEQUITY$/i.test(t.trim()) ? t.trim() : `${t.trim()} EQUITY`);
const modelHref = (r: DisplayRow) => `/companies?ticker=${encodeURIComponent(fullBBG(r.modelTicker ?? r.tickerBBG ?? ""))}&tab=model`;
const companyLink: React.CSSProperties = {
  color: PATRIA.kingBlue, textDecoration: "underline", textDecorationStyle: "dotted",
  textDecorationColor: "rgba(32,68,220,0.55)", textUnderlineOffset: 2,
};
// Mini botones de la columna Empresa: modelo del analista y Last Ficha.
const miniLinkBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", width: 16, height: 16, borderRadius: 4,
  color: PATRIA.kingBlue, background: "rgba(32,68,220,0.08)", border: "1px solid rgba(32,68,220,0.22)", flexShrink: 0,
};
const noFichaBadge: React.CSSProperties ={ marginLeft: 6, fontSize: 8.5, fontWeight: 700, color: PATRIA.pink, background: "rgba(248,72,94,0.12)", borderRadius: 3, padding: "1px 5px", letterSpacing: "0.02em" };
const sinBloqueBadge: React.CSSProperties = { marginLeft: 6, fontSize: 8.5, fontWeight: 700, color: "#fff", background: PATRIA.pink, borderRadius: 3, padding: "1px 5px", letterSpacing: "0.02em" };
const noModelBadge: React.CSSProperties = { marginLeft: 4, fontSize: 8.5, fontWeight: 700, color: TEXT2, background: "rgba(13,13,56,0.07)", borderRadius: 3, padding: "1px 5px", letterSpacing: "0.02em" };

/** Tooltip de la columna Empresa: de dónde salen los datos de la fila. */
function sourceTitle(r: DisplayRow, periodN: string | null): string | undefined {
  const p = periodN ?? "este trimestre";
  const fund = r.fundSource === "none"
    ? `Sin ficha para ${p}: fundamentales vacíos${r.fichaTicker ? "." : "; sin acciones, sin M.Cap ni múltiplos."}`
    : r.ssBlock === false
    ? `La ficha no trae el bloque "Stock Selection" (filas 10-17 de Send Ficha): fundamentales vacíos hasta que el analista la vuelva a subir con el bloque.`
    : null;
  const proj = r.projSource === "none"
    ? "Sin modelo del analista: proyecciones, payout y Rec/TP vacíos." : null;
  return fund || proj ? [fund, proj].filter(Boolean).join("\n") : undefined;
}
const editedBadge: React.CSSProperties ={ marginLeft: 6, fontSize: 8.5, fontWeight: 700, color: "#FF6B06", background: "rgba(255,107,6,0.35)", borderRadius: 3, padding: "1px 5px", letterSpacing: "0.02em" };
