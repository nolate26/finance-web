"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PATRIA, FONT_PRIMARY, FONT_SECONDARY } from "@/lib/patriaTheme";
import { affectedCols } from "@/lib/ssOverrideFields";
import { GROUP_RULE, EDIT_BG, EDIT_BORDER } from "./ssTokens";
import type { ColDef, CompanyGroup, DisplayRow, IndexAggRow, FundAggRow } from "./StockSelectionV1";

// ── Hoja imprimible de Stock Selection ──────────────────────────────────────────
// Legal apaisado, dos planas: la primera con una parte de las compañías, la segunda con
// el resto más los índices y los fondos. Se dispara con window.print(): el navegador
// ofrece "Guardar como PDF", que es el PDF que se pide.
//
// Se monta por portal directo en <body> para poder esconder TODO lo demás con una regla
// `body > *:not(#ss-print)`. En pantalla no se ve nunca: vive fuera de la vista (no con
// display:none, para poder medir su alto y ajustar el zoom de cada plana, ver fitPages). Reusa las mismas filas y definiciones de columna que la tabla, así que lo
// que se imprime es exactamente lo que está en pantalla, con sus grupos desplegados o no.

export interface PrintMeta {
  cartera: string | null;   // YYYY-MM-DD de la foto de carteras
  precios: string | null;   // YYYY-MM-DD del snapshot de retornos (total return último)
  periodo: string;          // "1Q26"
  tc: number;
}

export interface PrintColGroup { id: string; title: string; cols: ColDef[]; tint?: string }

export interface PrintProps {
  meta: PrintMeta;
  cols: PrintColGroup[];             // columnas de compañías, ya filtradas por lo visible
  page1: CompanyGroup[];
  page2: CompanyGroup[];
  sectionIdx: (name: string) => number;
  fixedMode: boolean;
  aggCols: PrintColGroup[];          // columnas de la tabla de índices / fondos
  indices: IndexAggRow[];
  fondos: FundAggRow[];
  aggRow: (name: string, v: Record<string, number | null>) => DisplayRow;
}

const INK = PATRIA.darkBlue;
const RULE_SOFT = "rgba(13,13,56,0.12)";    // entre filas
const BAND = "rgba(13,13,56,0.035)";        // banda alterna por grupo, como en pantalla
// Tintes de grupo aplanados sobre blanco (en papel no hay transparencias que valga la pena
// arriesgar): el bloque de Retornos lleva el suyo también en pantalla.
const TINT_SOLID: Record<string, string> = { "rgba(69,113,255,0.075)": "#F1F4FF" };

/** "2026-09-01" → "01-09-2026". */
const fmtDMY = (iso: string | null): string => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}-${m}-${y}` : iso;
};

// Área útil de la hoja: legal apaisado (355,6 × 215,9 mm) menos márgenes de 9 mm a los
// lados y 8 mm arriba y abajo.
const PAGE_W_MM = 355.6 - 18;
const PAGE_H_MM = 215.9 - 16;
const MM_PX = 96 / 25.4;
// Margen de seguridad sobre el alto: el motor de impresión redondea distinto que la
// pantalla, y pasarse por una línea manda una compañía sola a una tercera hoja.
const FIT_SAFETY = 0.96;
const ZOOM_MIN = 0.6; // más chico que esto ya no se lee: mejor que salga en más planas

/**
 * Zoom de cada plana MEDIDO, no estimado. La hoja vive fuera de pantalla con el ancho del
 * área útil y los mismos estilos que al imprimir, así que su alto natural es el que tendrá
 * en papel: zoom = alto disponible / alto natural (tope 1). Antes se estimaba contando
 * filas contra una capacidad fija, y como las filas de serie, los encabezados con grupos
 * desplegados y los separadores de sección no miden lo mismo, la estimación se quedaba
 * corta y la última compañía caía sola en una hoja más.
 */
function fitPages(root: HTMLElement | null) {
  if (!root) return;
  const avail = PAGE_H_MM * MM_PX * FIT_SAFETY;
  root.querySelectorAll<HTMLElement>(".pr-page").forEach((sec) => {
    sec.style.zoom = "1";
    const h = sec.scrollHeight;
    const z = h > 0 ? Math.max(ZOOM_MIN, Math.min(1, avail / h)) : 1;
    sec.style.zoom = String(z);
  });
}

export default function SsV1PrintView(p: PrintProps) {
  // El portal necesita el DOM: en SSR no hay body.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Se mide después de cada render (cambian filas o columnas visibles) y otra vez justo
  // antes de imprimir, por si cargaron fuentes o cambió algo desde el último render.
  useLayoutEffect(() => { fitPages(rootRef.current); }, [mounted, p.page1, p.page2, p.cols, p.aggCols, p.indices, p.fondos]);
  useEffect(() => {
    const onBefore = () => fitPages(rootRef.current);
    window.addEventListener("beforeprint", onBefore);
    return () => window.removeEventListener("beforeprint", onBefore);
  }, []);
  if (!mounted) return null;

  const header = (g: PrintColGroup[], firstLabel: string) => (
    <thead>
      <tr>
        <th rowSpan={2} className="pr-th pr-th-left">{firstLabel}</th>
        {g.map((grp) => (
          <th key={grp.id} colSpan={grp.cols.length} className="pr-th pr-th-group">{grp.title}</th>
        ))}
      </tr>
      <tr>
        {g.map((grp) => grp.cols.map((c, i) => (
          <th key={c.id} className={`pr-th pr-th-col${i === 0 ? " pr-first" : ""}`} style={{ textAlign: c.align ?? "right" }}>{c.label}</th>
        )))}
      </tr>
    </thead>
  );

  // Misma lógica de pintado que la tabla: sólo la celda directa del campo editado, y en
  // las series sólo la de su clase. Los colores de variación (azul/rosa) vienen en
  // `out.color`; los fondos (banda de grupo, tinte de Retornos, naranja de edición) se
  // resuelven acá porque en papel no hay hover ni sticky que los reemplace.
  const cells = (r: DisplayRow, g: PrintColGroup[], withEdits = true) => {
    const aff = withEdits && r.overrides?.length ? affectedCols(r.overrides, r.kind === "series" ? r.label : null) : null;
    return g.map((grp, gi) => grp.cols.map((c, i) => {
      const out = c.render(r);
      const edited = aff?.has(c.id) ?? false;
      const bg = edited ? EDIT_BG : grp.tint ? TINT_SOLID[grp.tint] ?? grp.tint : gi % 2 === 1 ? BAND : undefined;
      return (
        <td key={c.id} className={`pr-td${i === 0 ? " pr-first" : ""}${edited ? " pr-edit" : ""}`}
          style={{ textAlign: c.align ?? "right", color: out.color ?? INK, fontWeight: edited || (out.weight && out.weight >= 700) ? 700 : 400, background: bg }}>
          {out.text}
        </td>
      );
    }));
  };

  const companyRows = (groups: CompanyGroup[]) =>
    groups.map((g, gi) => {
      const rows = [g.cons, ...g.series];
      const sectionStart = p.fixedMode && gi > 0 && p.sectionIdx(g.cons.company) !== p.sectionIdx(groups[gi - 1].cons.company);
      return rows.map((r, ri) => {
        const isSeries = r.kind === "series";
        return (
          <tr key={`${r.company}-${r.label || "c"}`} className={`pr-tr${isSeries ? " pr-series" : ""}${sectionStart && ri === 0 ? " pr-section" : ""}`}>
            <td className="pr-td pr-td-left">
              {isSeries ? (
                <span className="pr-serie">↳ Serie {r.label} <span className="pr-tk">{r.seriesBBG ?? ""}</span></span>
              ) : (
                <span className="pr-name">{r.company}{r.kind === "consolidated" ? <span className="pr-badge">consol.</span> : null} <span className="pr-tk">{r.tickerBBG ?? ""}</span></span>
              )}
            </td>
            {cells(r, p.cols)}
          </tr>
        );
      });
    });

  return createPortal(
    <div id="ss-print" ref={rootRef} aria-hidden="true">
      <style>{`
        /* En pantalla la hoja existe pero FUERA de la vista, con el ancho del área útil del
           papel: así se puede medir su alto real (ver fitPages). display:none no tiene alto. */
        #ss-print { position: fixed; left: -100000px; top: 0; width: ${PAGE_W_MM}mm; visibility: hidden; pointer-events: none;
          color: ${INK}; font-family: ${FONT_PRIMARY}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        @media print {
          @page { size: legal landscape; margin: 8mm 9mm; }
          html, body { background: #fff !important; }
          body > *:not(#ss-print) { display: none !important; }
          #ss-print { position: static; left: auto; width: auto; visibility: visible; display: block !important; }
          .pr-page { page-break-after: always; break-after: page; }
          .pr-page:last-child { page-break-after: auto; break-after: auto; }
        }
        /* El resto aplica también en pantalla (fuera de la vista) para que la medición
           use exactamente los estilos con que se imprime. Las clases pr-* son sólo de acá. */
          .pr-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12pt; margin-bottom: 4pt; padding-bottom: 3pt; border-bottom: 1.5pt solid ${INK}; }
          .pr-meta { font-size: 7.5pt; line-height: 1.3; font-family: ${FONT_SECONDARY}; font-variant-numeric: tabular-nums; }
          .pr-meta b { font-weight: 700; }
          .pr-meta-mini { font-size: 6.5pt; color: rgba(13,13,56,0.7); font-family: ${FONT_SECONDARY}; font-variant-numeric: tabular-nums; }
          .pr-title { font-size: 10.5pt; font-weight: 700; letter-spacing: -0.01em; }
          .pr-sub { font-size: 6.5pt; color: rgba(13,13,56,0.6); }
          table.pr { border-collapse: collapse; width: 100%; table-layout: auto; }
          .pr-th { font-size: 5.3pt; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 1.2pt 2.2pt; white-space: nowrap; line-height: 1.15; }
          .pr-th-group { background: ${INK}; color: #fff; text-align: center; border-left: 1.2pt solid rgba(255,255,255,0.55); }
          .pr-th-left { background: ${INK}; color: #fff; text-align: left; vertical-align: bottom; min-width: 88pt; }
          .pr-th-col { color: ${INK}; background: #EEF1FA; border-bottom: 1pt solid ${INK}; }
          .pr-th-col.pr-first { border-left: 1.2pt solid ${GROUP_RULE}; }
          .pr-td { font-size: 5.9pt; font-family: ${FONT_SECONDARY}; font-variant-numeric: tabular-nums; padding: 0.7pt 2.2pt; white-space: nowrap; border-bottom: 0.35pt solid ${RULE_SOFT}; line-height: 1.15; }
          /* Divisoria entre grupos de columnas: misma alfa que en pantalla (GROUP_RULE),
             algo más gruesa porque a 6pt una hairline de 0.5pt desaparece al imprimir. */
          .pr-td.pr-first { border-left: 1.2pt solid ${GROUP_RULE}; }
          .pr-td-left { font-family: ${FONT_PRIMARY}; text-align: left; }
          .pr-name { font-size: 6.2pt; font-weight: 700; }
          .pr-tk { font-family: ${FONT_SECONDARY}; font-weight: 400; font-size: 5pt; color: rgba(13,13,56,0.55); margin-left: 3pt; }
          .pr-badge { font-size: 4.6pt; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: ${PATRIA.kingBlue}; margin-left: 3pt; }
          .pr-serie { font-size: 5.5pt; color: rgba(13,13,56,0.7); padding-left: 7pt; }
          /* Los tintes de fila van en el <tr> para que la banda de grupo y el naranja de
             edición (inline en el <td>) se compongan encima, igual que en pantalla. */
          .pr-series { background: #F5F7FD; }
          .pr-series .pr-td { font-size: 5.5pt; color: rgba(13,13,56,0.72); }
          /* Separador entre secciones del orden. En pantalla es SECTION_RULE (30% alfa),
             pero impreso a 6pt y con el zoom de ajuste a página esa línea se confunde con
             la regla entre filas: acá va sólida, en tinta, y con un respiro arriba. */
          .pr-section .pr-td { border-top: 2pt solid ${INK}; padding-top: 2pt; }
          .pr-edit { box-shadow: inset 0 0 0 0.6pt ${EDIT_BORDER}; }
          .pr-agg-title { font-size: 7.5pt; font-weight: 700; margin: 5pt 0 2.5pt; display: flex; align-items: center; gap: 5pt; }
          .pr-agg-title::before { content: ""; width: 2.5pt; height: 8.5pt; background: ${INK}; border-radius: 1pt; }
          .pr-agg tr { background: #EDFCFB; }
          .pr-agg tr.pr-fondo { background: #F0F2FB; }
          .pr-agg .pr-fondo-first .pr-td { border-top: 1.5pt solid ${PATRIA.blue}; }
          .pr-agg-name { font-size: 6.2pt; font-weight: 700; }
          .pr-agg-n { font-family: ${FONT_SECONDARY}; font-size: 5pt; color: rgba(13,13,56,0.55); margin-left: 3pt; }
          .pr-foot { margin-top: 3pt; font-size: 5.4pt; color: rgba(13,13,56,0.55); font-family: ${FONT_SECONDARY}; }
          #ss-print tr { page-break-inside: avoid; break-inside: avoid; }
      `}</style>

      {/* ── Plana 1 ─────────────────────────────────────────────────────── */}
      <section className="pr-page">
        <div className="pr-head">
          <div className="pr-meta">
            <div><b>Fecha del cierre de la cartera:</b> {fmtDMY(p.meta.cartera)}</div>
            <div><b>Precios (total return último):</b> {fmtDMY(p.meta.precios)}</div>
            <div><b>Resultados:</b> {p.meta.periodo}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="pr-title">Stock Selection · Chile</div>
            <div className="pr-sub">USD mn · TC USD/CLP {p.meta.tc.toLocaleString("es-CL")} · plana 1 de 2</div>
          </div>
        </div>
        <table className="pr">
          {header(p.cols, "Empresa")}
          <tbody>{companyRows(p.page1)}</tbody>
        </table>
      </section>

      {/* ── Plana 2 ─────────────────────────────────────────────────────── */}
      <section className="pr-page">
        <div className="pr-head">
          <div className="pr-meta-mini">
            Cartera al {fmtDMY(p.meta.cartera)} · Precios al {fmtDMY(p.meta.precios)} · Resultados {p.meta.periodo}
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="pr-title">Stock Selection · Chile</div>
            <div className="pr-sub">USD mn · TC USD/CLP {p.meta.tc.toLocaleString("es-CL")} · plana 2 de 2</div>
          </div>
        </div>
        {p.page2.length > 0 && (
          <table className="pr">
            {header(p.cols, "Empresa")}
            <tbody>{companyRows(p.page2)}</tbody>
          </table>
        )}

        {(p.indices.length > 0 || p.fondos.length > 0) && (
          <>
            <div className="pr-agg-title">Índices y fondos — sumaproducto</div>
            <table className="pr pr-agg">
              {header(p.aggCols, "Índice / Fondo")}
              <tbody>
                {p.indices.map((a) => (
                  <tr key={`i-${a.index}`} className="pr-tr">
                    <td className="pr-td pr-td-left"><span className="pr-agg-name">{a.index}</span><span className="pr-agg-n">{a.count}</span></td>
                    {cells(p.aggRow(a.index, a.v), p.aggCols)}
                  </tr>
                ))}
                {p.fondos.map((f, i) => (
                  <tr key={`f-${f.fondo}`} className={`pr-tr pr-fondo${i === 0 ? " pr-fondo-first" : ""}`}>
                    <td className="pr-td pr-td-left"><span className="pr-agg-name" style={{ color: PATRIA.blue }}>{f.fondo}</span><span className="pr-agg-n">{f.count}</span></td>
                    {cells(p.aggRow(f.fondo, f.v), p.aggCols)}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <div className="pr-foot">
          Fundamentales: fichas (millones, moneda local → USD al TC indicado) · Acciones: ficha ·Proyecciones, payout y Rec: modelo del analista ·
          Precios: Yahoo Finance · Retornos: Bloomberg (total return, dividendos brutos) · Índices y fondos = Σ (M.Cap y fundamentales × peso); los múltiplos salen de esas sumas.
          {" "}Columnas impresas = las visibles en pantalla al momento de imprimir.
        </div>
      </section>
    </div>,
    document.body,
  );
}
