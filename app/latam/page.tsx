"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import LastFicha from "@/components/chile/LastFicha";
import ResumenResultados from "@/components/chile/ResumenResultados";

// Latam: las fichas de compañías fuera de Chile (empresas_industrias_v2.country_risk ≠ "CL").
// Mismas vistas que Chile → Last Ficha y Resumen de Resultados, con region="latam": una ficha
// brasileña, mexicana, etc. cae acá sola, sin tocar el universo chileno ni su temporada.
type ActiveTab = "last-ficha" | "resumen";

const TABS: { key: ActiveTab; label: string }[] = [
  { key: "last-ficha", label: "Last Ficha" },
  { key: "resumen",    label: "Resumen de Resultados" },
];
const isTab = (t: string | null): t is ActiveTab => TABS.some((x) => x.key === t);

export default function LatamPage() {
  return (
    <Suspense fallback={null}>
      <LatamPageContent />
    </Suspense>
  );
}

function LatamPageContent() {
  // Deep link: /latam?tab=last-ficha&ticker=ECOR3%20BZ%20EQUITY (desde Resumen de Resultados).
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tickerParam = searchParams.get("ticker");
  const [activeTab, setActiveTab] = useState<ActiveTab>(isTab(tabParam) ? tabParam : "last-ficha");
  useEffect(() => { if (isTab(tabParam)) setActiveTab(tabParam); }, [tabParam, tickerParam]);

  return (
    <div className="max-w-[1600px] mx-auto page-shell">
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: "#0D0D38", letterSpacing: "-0.035em", lineHeight: 1.15, margin: 0 }}>
            Latam Equities
          </h1>
          <p style={{ fontSize: 12, marginTop: 5, color: "rgba(13,13,56,0.62)", fontWeight: 500, letterSpacing: "0.01em" }}>
            Fichas de compañías fuera de Chile · Brasil, México, Perú, Colombia…
          </p>
        </div>
      </div>

      <div
        className="tab-rail flex items-center mb-5"
        style={{
          gap: 2, padding: "3px", borderRadius: 10,
          background: "rgba(13,13,56,0.04)",
          border: "1px solid rgba(13,13,56,0.08)",
          width: "fit-content",
        }}
      >
        {TABS.map(({ key: tab, label }) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className="px-5 py-1.5 rounded-lg text-sm transition-all"
              style={{
                background: active ? "#FFFFFF"  : "transparent",
                color:      active ? "#0D0D38"  : "rgba(13,13,56,0.62)",
                border:     active ? "1px solid rgba(13,13,56,0.11)" : "1px solid transparent",
                boxShadow:  active ? "0 1px 3px rgba(13,13,56,0.09)" : "none",
                fontWeight: active ? 700 : 500,
                cursor: "pointer",
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {activeTab === "last-ficha" && (
        <LastFicha key={tickerParam ?? ""} region="latam" initialTicker={tabParam === "last-ficha" ? tickerParam : null} />
      )}
      {activeTab === "resumen" && <ResumenResultados region="latam" />}
    </div>
  );
}
