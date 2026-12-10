import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { tickerFromPath } from "@/lib/issuer";
import { requireAdmin } from "@/lib/auth";
import { handleRevision } from "@/lib/modelRevision";

export const dynamic = "force-dynamic";

// ── Types ──────────────────────────────────────────────────────────────────────
export interface ModelFinancialRow {
  year:          number;
  fxConsensus:   number | null;   // model → consensus currency (per year)
  fxEop:         number | null;   // market cap → model currency (per year, hist + proj)
  revenue:       number | null;
  ebit:          number | null;
  taxRate:       number | null;
  da:            number | null;
  ebitda:        number | null;
  netFinExp:     number | null;
  taxes:         number | null;
  netIncome:     number | null;
  eps:           number | null;
  sharesOut:     number | null;
  netDebt:       number | null;
  minorities:    number | null;
  controllingEq: number | null;
  tangibleEq:    number | null;
  ppe:           number | null;
  workingCapital:number | null;
  fcf:           number | null;
  capex:         number | null;
  assetSales:    number | null;
  fcfe:          number | null;
  dividend:      number | null;
  payout:        number | null;
  buybacks:      number | null;
  dps:           number | null;
  sharePrice:    number | null;
  marketCap:     number | null;
}

export interface ModelHeaderSnap {
  ticker:     string;
  updateDate: string;
  recc:       string | null;
  tp:         number | null;
  analyst:    string | null;
  link:       string | null;
  currency:   string | null;
  unit:       string | null;   // "mn" | "000 mn" — analyst's number scale
  hasSeries:  boolean;         // flag del analista (celda C9 de la macro); false en modelos previos
  thesis:     string | null;
}

export interface ModelKpiRow {
  year:        number;
  sectionName: string;
  kpiName:     string;
  kpiOrder:    number;
  value:       number | null;
}

export interface ModelSnapshot {
  header:     ModelHeaderSnap;
  financials: ModelFinancialRow[];
  kpis:       ModelKpiRow[];
}

export interface ModelHistoryPayload {
  snapshots: ModelSnapshot[];
  // Precio de mercado más reciente (price_range_52w). El explorer lo usa para sobre-escribir
  // el precio de los años proyectados y recalcular los múltiplos con el precio vivo.
  // `marketCap` es el de Bloomberg (unidades de moneda) y sólo entra en juego cuando el header
  // tiene has_series (dual-class); null en filas anteriores al 2026-09-16.
  livePrice: { value: number; date: string; marketCap: number | null } | null;
  // Moneda de cotización (empresas_industrias_v2.moneda). Con ella el explorer interpreta el
  // fx_eop del analista: tipo de cambio si difiere de la moneda del modelo, escala si no.
  listingCurrency: string | null;
}

// Keep backward compat alias
export interface ModelPayload {
  header:     ModelHeaderSnap | null;
  financials: ModelFinancialRow[];
}

// ── Helper ─────────────────────────────────────────────────────────────────────
function mapRow(r: {
  year: number; fxConsensus: number | null; fxEop: number | null;
  revenue: number | null; ebit: number | null; taxRate: number | null;
  da: number | null; ebitda: number | null; netFinExp: number | null;
  taxes: number | null; netIncome: number | null;
  eps: number | null; sharesOut: number | null; netDebt: number | null; minorities: number | null;
  controllingEq: number | null; tangibleEq: number | null; ppe: number | null;
  workingCapital: number | null; fcf: number | null; capex: number | null;
  assetSales: number | null; fcfe: number | null; dividend: number | null;
  payout: number | null; buybacks: number | null; dps: number | null;
  sharePrice: number | null; marketCap: number | null;
}): ModelFinancialRow {
  return {
    year:           r.year,
    fxConsensus:    r.fxConsensus    ?? null,
    fxEop:          r.fxEop          ?? null,
    revenue:        r.revenue        ?? null,
    ebit:           r.ebit           ?? null,
    taxRate:        r.taxRate        ?? null,
    da:             r.da             ?? null,
    ebitda:         r.ebitda         ?? null,
    netFinExp:      r.netFinExp      ?? null,
    taxes:          r.taxes          ?? null,
    netIncome:      r.netIncome      ?? null,
    eps:            r.eps            ?? null,
    sharesOut:      r.sharesOut      ?? null,
    netDebt:        r.netDebt        ?? null,
    minorities:     r.minorities     ?? null,
    controllingEq:  r.controllingEq  ?? null,
    tangibleEq:     r.tangibleEq     ?? null,
    ppe:            r.ppe            ?? null,
    workingCapital: r.workingCapital ?? null,
    fcf:            r.fcf            ?? null,
    capex:          r.capex          ?? null,
    assetSales:     r.assetSales     ?? null,
    fcfe:           r.fcfe           ?? null,
    dividend:       r.dividend       ?? null,
    payout:         r.payout         ?? null,
    buybacks:       r.buybacks       ?? null,
    dps:            r.dps            ?? null,
    sharePrice:     r.sharePrice     ?? null,
    marketCap:      r.marketCap      ?? null,
  };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> },
) {
  const { ticker: rawTicker } = await params;
  const ticker = tickerFromPath(rawTicker);

  try {
    const headers = await prisma.modelHeader.findMany({
      // El ticker llega desde companies/list en MAYÚSCULAS (empresas_industrias_v2) y
      // model_headers usa su propia capitalización → comparar con UPPER en ambos lados.
      where:   { ticker },
      orderBy: { updateDate: "desc" },
      take:    12,
      select:  {
        ticker:     true,
        updateDate: true,
        recc:       true,
        tp:         true,
        analyst:    true,
        link:       true,
        currency:   true,
        unit:       true,
        hasSeries:  true,
        thesis:     true,
        financials: {
          orderBy: { year: "asc" },
          select: {
            year: true, fxConsensus: true, fxEop: true,
            revenue: true, ebit: true, taxRate: true, da: true,
            ebitda: true, netFinExp: true, taxes: true, netIncome: true, eps: true,
            sharesOut: true, netDebt: true, minorities: true, controllingEq: true,
            tangibleEq: true, ppe: true, workingCapital: true, fcf: true, capex: true,
            assetSales: true, fcfe: true, dividend: true, payout: true, buybacks: true,
            dps: true, sharePrice: true, marketCap: true,
          },
        },
        kpis: {
          // Orden de inserción (≈ orden de la planilla); el builder preserva este orden.
          orderBy: { id: "asc" },
          select: {
            year: true, sectionName: true, kpiName: true, kpiOrder: true, value: true,
          },
        },
      },
    });

    // Precio de mercado más reciente (px_last). Match case-insensitive: los tickers difieren
    // en casing/espacios entre tablas (price_range_52w está limpio; el param viene de empresas).
    const [priceRow, empresa] = await Promise.all([
      prisma.priceRange52w.findFirst({
        where:   { ticker },
        orderBy: { date: "desc" },
        select:  { pxLast: true, date: true, marketCap: true },
      }),
      prisma.empresasIndustriasV2.findFirst({
        where:  { tickerBloomberg: { equals: ticker, mode: "insensitive" } },
        select: { moneda: true },
      }).catch(() => null),
    ]);
    const livePrice = priceRow
      ? { value: priceRow.pxLast, date: priceRow.date.toISOString().slice(0, 10), marketCap: priceRow.marketCap ?? null }
      : null;

    const snapshots: ModelSnapshot[] = headers.map((h) => ({
      header: {
        ticker:     h.ticker,
        updateDate: h.updateDate.toISOString().slice(0, 10),
        recc:       h.recc     ?? null,
        tp:         h.tp       ?? null,
        analyst:    h.analyst  ?? null,
        link:       h.link     ?? null,
        currency:   h.currency ?? null,
        unit:       h.unit     ?? null,
        hasSeries:  h.hasSeries,
        thesis:     h.thesis   ?? null,
      },
      financials: h.financials.map(mapRow),
      kpis: h.kpis.map(k => ({
        year:        k.year,
        sectionName: k.sectionName,
        kpiName:     k.kpiName,
        kpiOrder:    k.kpiOrder,
        value:       k.value ?? null,
      })),
    }));

    return NextResponse.json({
      snapshots, livePrice, listingCurrency: empresa?.moneda?.trim().toUpperCase() || null,
    } satisfies ModelHistoryPayload);
  } catch (e) {
    console.error("[model]", e);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ── PATCH — revisión manual de recomendación / TP / tesis (cualquier usuario) ──────
// Crea una versión de hoy con las mismas estimaciones; ver lib/modelRevision.ts.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> },
) {
  const { ticker: rawTicker } = await params;
  return handleRevision("company", req, tickerFromPath(rawTicker));
}

// ── DELETE — borra una versión (snapshot) del modelo por updateDate (solo admin) ──
// Cascada a model_financials / model_kpis vía onDelete: Cascade. Match del ticker
// case-insensitive porque model_headers puede diferir en capitalización del param.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> },
) {
  const deny = await requireAdmin();
  if (deny) return deny;

  const { ticker: rawTicker } = await params;
  const ticker = tickerFromPath(rawTicker);
  const updateDate = req.nextUrl.searchParams.get("updateDate");

  if (!updateDate) {
    return NextResponse.json({ error: "Falta updateDate" }, { status: 400 });
  }
  const date = new Date(updateDate);
  if (isNaN(date.getTime())) {
    return NextResponse.json({ error: "updateDate inválido" }, { status: 400 });
  }

  try {
    const { count } = await prisma.modelHeader.deleteMany({
      where: { ticker, updateDate: date },
    });
    if (count === 0) {
      return NextResponse.json({ error: "Versión no encontrada" }, { status: 404 });
    }
    return NextResponse.json({ deleted: count });
  } catch (e) {
    console.error("[model DELETE]", e);
    return NextResponse.json({ error: "No se pudo eliminar la versión" }, { status: 500 });
  }
}
