import type { Prisma } from "@prisma/client";
import { periodLabel } from "@/lib/quarters";

/**
 * Archivo de comentarios de fichas reemplazadas.
 *
 * Hay una sola ficha viva por empresa (o por título, en las multi): al subir la nueva se
 * borran la fila y el PDF de la anterior. El "Earnings comment" que traía no se pierde:
 * pasa a Company Meetings (`email_research`) como una nota "Earnings" por empresa, igual
 * que un correo con varios tickers genera una nota por ticker.
 */

export interface ReplacedFicha {
  id:          string;
  fiscalYear:  number;
  quarter:     number;
  month:       number | null;
  title:       string;
  description: string | null;
  uploadedBy:  string | null;
  createdAt:   Date;
  tickers:     string[];
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Texto plano → HTML: línea en blanco separa párrafos, salto simple = <br>. */
function textToHtml(text: string): string {
  return text.trim().replace(/\r\n?/g, "\n").split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 1em">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/** Día de carga en Chile (no en UTC: de noche saldría el día siguiente). */
const chileDay = (d: Date) => new Date(d.toLocaleDateString("en-CA", { timeZone: "America/Santiago" }));

/** Notas a crear para una ficha que se va a reemplazar; [] si no tenía comentario. */
export function archivedCommentNotes(f: ReplacedFicha): Prisma.EmailResearchCreateManyInput[] {
  if (!f.description?.trim()) return [];
  const html  = textToHtml(f.description);
  const title = `Earnings comment ${periodLabel(f.fiscalYear, f.quarter, f.month)} · ${f.title}`.slice(0, 255);
  return f.tickers.map((company) => ({
    schemaVersion: "1.0",
    company,
    date:      chileDay(f.createdAt),
    category:  "Earnings",
    title,
    html,
    from:      f.uploadedBy,
    // Única por (messageId, company): una misma ficha no se puede archivar dos veces.
    messageId: `ficha:${f.id}`,
  }));
}
