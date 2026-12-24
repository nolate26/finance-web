import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Una compañía de la tabla comparativa de liquidez. Montos en USD (no en millones). */
export interface LiquidityRow {
  ticker:   string;
  nombre:   string;
  country:  string | null;   // country_risk (CL, BR, MX…)
  industry: string | null;   // industria_gics
  date:     string;          // YYYY-MM-DD del snapshot
  adv5d:    number | null;
  adv3m:    number | null;
  adv6m:    number | null;
}

/**
 * GET /api/companies/liquidity
 * liquidity_snapshot completo con nombre, país e industria de la maestra: alimenta la tabla
 * que se abre desde la tarjeta Liquidity del deep dive. Los tickers que no están en
 * empresas_industrias_v2 se omiten, igual que en el sidebar (no se podrían abrir).
 */
export async function GET() {
  try {
    const [snaps, empresas] = await Promise.all([
      prisma.liquiditySnapshot.findMany(),
      prisma.empresasIndustriasV2.findMany({
        select: { tickerBloomberg: true, nombreLatam: true, countryRisk: true, industriaGics: true },
      }),
    ]);
    const master = new Map(empresas.map((e) => [e.tickerBloomberg, e]));

    const rows: LiquidityRow[] = [];
    for (const s of snaps) {
      const e = master.get(s.ticker);
      if (!e) continue;
      rows.push({
        ticker:   s.ticker,
        nombre:   e.nombreLatam,
        country:  e.countryRisk.trim().toUpperCase() || null,
        industry: e.industriaGics.trim() || null,
        date:     s.date.toISOString().slice(0, 10),
        adv5d:    s.avgDailyValueTraded5d,
        adv3m:    s.avgDailyValueTraded3m,
        adv6m:    s.avgDailyValueTraded6m,
      });
    }
    return NextResponse.json({ rows });
  } catch (err) {
    console.error("[companies/liquidity]", err);
    return NextResponse.json({ error: "Failed to fetch liquidity" }, { status: 500 });
  }
}
