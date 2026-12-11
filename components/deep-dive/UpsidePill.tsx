"use client";

import React from "react";
import { PATRIA, FONT_SECONDARY } from "@/lib/patriaTheme";

// Upside / downside de un precio contra otro, en relleno sólido para que se lea de un
// vistazo: azul con ▲ si es positivo, rosado con ▼ si es negativo (el manual no tiene verde).

export const UP_COLOR   = PATRIA.blue;
export const DOWN_COLOR = PATRIA.pink;

export default function UpsidePill({ value, size = "md", suffix }: {
  value: number | null;
  size?: "sm" | "md" | "lg";
  /** Texto después del %, p.ej. "vs 60,450". */
  suffix?: React.ReactNode;
}) {
  if (value === null || !isFinite(value)) return <span style={{ color: "rgba(13,13,56,0.45)" }}>—</span>;
  const up = value >= 0;
  const fs = size === "lg" ? 14 : size === "sm" ? 11 : 12;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span style={{
        display: "inline-flex", alignItems: "center", gap: 4,
        padding: size === "lg" ? "3px 10px" : "1px 8px", borderRadius: 4,
        background: up ? UP_COLOR : DOWN_COLOR, color: PATRIA.white,
        fontSize: fs, fontWeight: 800, fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
      }}>
        <span style={{ fontSize: fs - 3 }}>{up ? "▲" : "▼"}</span>
        {up ? "+" : "−"}{Math.abs(value * 100).toFixed(1)}%
      </span>
      {suffix && <span style={{ fontSize: fs - 1, color: "rgba(13,13,56,0.62)", fontFamily: FONT_SECONDARY, fontVariantNumeric: "tabular-nums" }}>{suffix}</span>}
    </span>
  );
}
