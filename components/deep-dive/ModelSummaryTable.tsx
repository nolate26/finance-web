"use client";

import React from "react";
import { PATRIA, FONT_PRIMARY, TEXT, BORDER } from "@/lib/patriaTheme";

// Resumen del modelo (panel de arriba de ModelExplorer / BankModelExplorer), agrupado en
// bloques con título para que no sea una lista larga de filas sueltas.

export interface SummaryRow   { label: string; value: React.ReactNode; title?: string }
export interface SummaryGroup { title: string; rows: SummaryRow[] }

export default function ModelSummaryTable({ groups }: { groups: SummaryGroup[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {groups.filter(g => g.rows.length).map(g => (
        <div key={g.title}>
          <div style={{
            fontFamily: FONT_PRIMARY, fontSize: 10, fontWeight: 700, letterSpacing: "0.10em", textTransform: "uppercase",
            color: PATRIA.kingBlue, paddingBottom: 3, marginBottom: 3, borderBottom: `1px solid ${BORDER.base}`,
          }}>
            {g.title}
          </div>
          <table style={{ borderCollapse: "collapse", fontSize: 12, width: "100%" }}>
            <tbody>
              {g.rows.map(({ label, value, title }) => (
                <tr key={label}>
                  <td title={title} style={{
                    padding: "3px 12px 3px 0", color: TEXT.label, fontWeight: 500, whiteSpace: "nowrap",
                    verticalAlign: "top", width: 1, cursor: title ? "help" : undefined,
                  }}>
                    {label}
                  </td>
                  <td style={{ padding: "3px 0", verticalAlign: "top" }}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
