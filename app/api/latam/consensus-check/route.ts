import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAdmin } from "@/lib/auth";
import { bankEffMarketCap, bankPe, companyEffMarketCap, companyEvEbitda, companyPe, type LiveQuote } from "@/lib/modelMultiples";

export const dynamic = "force-dynamic";

export interface ConsensusCheckRow {
  ticker:     string;
  updateDate: string;
  analyst:    string | null;
  recc:       string | null;
  tp:          number | null;
  upside:      number | null;   // vs precio de mercado actual (px_last del último día)
  upsideModel: number | null;   // upside del analista al hacer el modelo (vs share_price del modelo)
  thesis:      string | null;
  country:    string | null;   // empresas_industrias_v2.country_risk (AR, BR, CL, …)
  industry:   string | null;   // empresas_industrias_v2.industria_gics
  // Moneda y unidad declaradas por el analista en el header del modelo (empresa o banco),
  // las mismas que muestra el deep-dive en "Reported CCY : USD · mn".
  currency:    string | null;  // ModelHeader/BankHeader.currency ("USD", "CLP mm", …)
  unit:        string | null;  // ModelHeader/BankHeader.unit ("mn" | "000 mn")
  moneda: {
    rev1FY:    number | null;
    rev2FY:    number | null;
    ebitda1FY: number | null;
    ebitda2FY: number | null;
    ni1FY:     number | null;
    ni2FY:     number | null;
  };
  consensus: {
    rev1FY:    number | null;
    rev2FY:    number | null;
    ebitda1FY: number | null;
    ebitda2FY: number | null;
    ni1FY:     number | null;
    ni2FY:     number | null;
  };
  // Múltiplos del modelo (misma fórmula que ModelExplorer / BankModelExplorer, vía
  // lib/modelMultiples): market cap al precio vivo (px_last) sobre EBITDA / NI proyectados.
  // Bancos no tienen EBITDA → evEbitda siempre null.
  multiples: {
    evEbitda1FY: number | null;
    evEbitda2FY: number | null;
    pe1FY:       number | null;
    pe2FY:       number | null;
  };
  // Sólo llega a true para el admin: el resto nunca recibe las filas ocultas.
  hidden?:     boolean;
  // Contexto de la actualización (model_update_notes) de ESTA versión del modelo: el mismo
  // comentario que se escribe en el deep-dive, fila "Model updated". null = sin comentario.
  updateNote:  { note: string; updatedBy: string | null; updatedAt: string } | null;
}

export interface ConsensusCheckPayload {
  rows:       ConsensusCheckRow[];
  year1FY:    number;
  year2FY:    number;
  pricesAsOf: string | null;   // último día de precios (price_range_52w) usado para el Upside
}

// Consensus is ingested in inconsistent scales: for some tickers it is stored ~1000×
// the model ("Moneda") scale (which the client's ÷1000 assumes), for others already in
// model scale. Detect the per-ticker factor from a reference metric (where both sides
// exist) and rescale consensus to the expected "1000× model" scale so the client's
// ÷1000 yields the right number. The factor is always a power of 1000 (usually 1 or 1000).
function consensusScaleFactor(moneda: (number | null)[], consensus: (number | null)[]): number {
  for (let i = 0; i < moneda.length; i++) {
    const m = moneda[i];
    const c = consensus[i];
    if (m != null && c != null && m !== 0 && c !== 0) {
      const ratio = c / m;                                   // target ≈ 1000
      const exp   = Math.round(Math.log(1000 / ratio) / Math.log(1000));
      return Math.pow(1000, exp);
    }
  }
  return 1;
}

// Modelo → moneda del consenso: multiplica por el fx del analista (no-op si es null).
// El sentido (fx o 1/fx) lo decide el analista; acá sólo multiplicamos.
const applyFx = (v: number | null | undefined, fx: number | null | undefined): number | null =>
  v == null ? null : v * (fx ?? 1);

// Clave canónica para joins por ticker entre tablas. Los tickers vienen con casing
// distinto entre tablas y, a veces, con espacios sobrantes (p.ej. bank_headers guarda
// "NU US Equity " con espacio final, mientras price/consensus lo tienen limpio). Sin
// trim, el match exacto falla y la fila queda sin precio/consenso. Normalizamos siempre.
const normTicker = (t: string) => t.trim().toUpperCase();

function scaledConsensus(
  moneda: ConsensusCheckRow["moneda"],
  raw:    ConsensusCheckRow["consensus"],
): ConsensusCheckRow["consensus"] {
  const k = consensusScaleFactor(
    [moneda.ni1FY, moneda.ni2FY, moneda.rev1FY, moneda.rev2FY, moneda.ebitda1FY, moneda.ebitda2FY],
    [raw.ni1FY,    raw.ni2FY,    raw.rev1FY,    raw.rev2FY,    raw.ebitda1FY,    raw.ebitda2FY],
  );
  const mul = (v: number | null) => (v == null ? null : v * k);
  return {
    rev1FY:    mul(raw.rev1FY),    rev2FY:    mul(raw.rev2FY),
    ebitda1FY: mul(raw.ebitda1FY), ebitda2FY: mul(raw.ebitda2FY),
    ni1FY:     mul(raw.ni1FY),     ni2FY:     mul(raw.ni2FY),
  };
}

export async function GET() {
  try {
    const year1FY = new Date().getFullYear();
    const year2FY = year1FY + 1;

    // Latest header per ticker for companies (ModelHeader) and banks (BankHeader).
    const [latestHeaders, latestBankHeadersRaw] = await Promise.all([
      prisma.modelHeader.findMany({
        distinct: ["ticker"],
        orderBy:  { updateDate: "desc" },
        select:   { ticker: true, updateDate: true, analyst: true, recc: true, tp: true, thesis: true, currency: true, unit: true, hasSeries: true },
      }),
      prisma.bankHeader.findMany({
        distinct: ["ticker"],
        orderBy:  { updateDate: "desc" },
        select:   { ticker: true, updateDate: true, analyst: true, recc: true, tp: true, thesis: true, currency: true, unit: true },
      }),
    ]);

    // Company precedence: a ticker present as a company is never treated as a bank.
    const companyTickerSet = new Set(latestHeaders.map((h) => h.ticker));
    const latestBankHeaders = latestBankHeadersRaw.filter((b) => !companyTickerSet.has(b.ticker));

    if (latestHeaders.length === 0 && latestBankHeaders.length === 0) {
      return NextResponse.json({ rows: [], year1FY, year2FY, pricesAsOf: null } satisfies ConsensusCheckPayload);
    }

    // Fecha de referencia = último día de precios de la tabla (para el badge "Prices as of").
    // OJO: el Upside NO se ata a ese día exacto — la ingesta llega despareja por ticker, así que
    // fijar una sola fecha global dejaba sin upside a nombres recién agregados o atrasados. En su
    // lugar traemos una ventana reciente y tomamos, por ticker, su ÚLTIMO precio disponible.
    const latestPriceRow = await prisma.priceRange52w.findFirst({
      orderBy: { date: "desc" }, select: { date: true },
    });
    const pricesAsOfDate = latestPriceRow?.date ?? null;
    const pricesAsOf     = pricesAsOfDate ? pricesAsOfDate.toISOString().slice(0, 10) : null;
    // Ventana hacia atrás desde el último día; suficiente para cubrir el rezago de ingesta.
    const PRICE_WINDOW_DAYS = 14;
    const priceWindowStart  = pricesAsOfDate
      ? new Date(pricesAsOfDate.getTime() - PRICE_WINDOW_DAYS * 86_400_000)
      : null;

    // Financials for each ticker's latest snapshot, for year1FY and year2FY.
    const [financials, bankFinancials, consensusRows, empresas, prices, refPrices, bankRefPrices] = await Promise.all([
      latestHeaders.length
        ? prisma.modelFinancials.findMany({
            where: {
              OR: latestHeaders.map((h) => ({
                ticker: h.ticker, updateDate: h.updateDate, year: { in: [year1FY, year2FY] },
              })),
            },
            select: {
              ticker: true, year: true, fxConsensus: true, revenue: true, ebitda: true, netIncome: true, sharePrice: true,
              // Insumos de los múltiplos (market cap efectivo + EV = mcap + net debt).
              sharesOut: true, fxEop: true, marketCap: true, netDebt: true,
            },
          })
        : Promise.resolve([] as {
            ticker: string; year: number; fxConsensus: number | null; revenue: number | null; ebitda: number | null; netIncome: number | null; sharePrice: number | null;
            sharesOut: number | null; fxEop: number | null; marketCap: number | null; netDebt: number | null;
          }[]),
      latestBankHeaders.length
        ? prisma.bankFinancials.findMany({
            where: {
              OR: latestBankHeaders.map((b) => ({
                ticker: b.ticker, updateDate: b.updateDate, year: { in: [year1FY, year2FY] },
              })),
            },
            select: { ticker: true, year: true, revenue: true, controllingNetIncome: true, sharePrice: true, shares: true, marketCap: true },
          })
        : Promise.resolve([] as { ticker: string; year: number; revenue: number | null; controllingNetIncome: number | null; sharePrice: number | null; shares: number | null; marketCap: number | null }[]),
      // Consensus para los 2 FY; el ticker se matchea case-insensitive en JS (abajo) porque
      // consensus_estimates trae casing distinto a model_headers / empresas_industrias_v2.
      // DISTINCT ON deja sólo el último valor por (ticker, metric, period): antes se traían
      // las ~65k filas de historia para usar ~2k. Se re-ordena por fecha desc para que el
      // "primero gana" de abajo siga eligiendo el más nuevo entre variantes de casing.
      prisma.$queryRaw<{ ticker: string; metric: string; period: string; value: number; date: Date }[]>`
        SELECT DISTINCT ON (ticker, metric, period) ticker, metric, period, value, date
        FROM consensus_estimates
        WHERE metric IN ('NET_INCOME', 'EBITDA', 'REVENUE')
          AND period IN (${String(year1FY)}, ${String(year2FY)})
        ORDER BY ticker, metric, period, date DESC
      `.then((rows) => rows.sort((a, b) => b.date.getTime() - a.date.getTime())),
      // País (country_risk) e industria (industria_gics) por ticker Bloomberg.
      prisma.empresasIndustriasV2.findMany({
        select: { tickerBloomberg: true, countryRisk: true, industriaGics: true },
      }),
      // Precios de la ventana reciente (px_last + market cap Bloomberg) para el Upside y los
      // múltiplos. Ordenados por fecha desc para quedarnos, por ticker, con la fila más nueva.
      priceWindowStart
        ? prisma.priceRange52w.findMany({
            where:   { date: { gte: priceWindowStart } },
            orderBy: { date: "desc" },
            select:  { ticker: true, date: true, pxLast: true, marketCap: true },
          })
        : Promise.resolve([] as { ticker: string; date: Date; pxLast: number; marketCap: number | null }[]),
      // Precio de referencia del modelo para "Upside @Model": algunos analistas NO cargan el
      // share_price en los años proyectados (year1FY/year2FY) sino en el último año con dato real
      // (p.ej. 2025). Traemos todos los años ≤ year1FY con share_price no nulo, ordenados por año
      // desc, para quedarnos por ticker con el del mayor año disponible.
      latestHeaders.length
        ? prisma.modelFinancials.findMany({
            where: {
              OR: latestHeaders.map((h) => ({
                ticker: h.ticker, updateDate: h.updateDate, year: { lte: year1FY }, sharePrice: { not: null },
              })),
            },
            orderBy: { year: "desc" },
            select:  { ticker: true, sharePrice: true },
          })
        : Promise.resolve([] as { ticker: string; sharePrice: number | null }[]),
      latestBankHeaders.length
        ? prisma.bankFinancials.findMany({
            where: {
              OR: latestBankHeaders.map((b) => ({
                ticker: b.ticker, updateDate: b.updateDate, year: { lte: year1FY }, sharePrice: { not: null },
              })),
            },
            orderBy: { year: "desc" },
            select:  { ticker: true, sharePrice: true },
          })
        : Promise.resolve([] as { ticker: string; sharePrice: number | null }[]),
    ]);

    // Cotización más reciente por ticker: normTicker → { px_last, market cap }. Como `prices`
    // viene ordenado por fecha desc, la primera aparición de cada ticker es su última fila.
    const priceMap = new Map<string, LiveQuote>();
    for (const p of prices) {
      const k = normTicker(p.ticker);
      if (!priceMap.has(k)) priceMap.set(k, { price: p.pxLast, marketCap: p.marketCap ?? null });
    }

    // Precio de referencia del modelo por ticker: normTicker → share_price del mayor año ≤ year1FY
    // con valor válido. refPrices/bankRefPrices vienen ordenados por año desc, así que la primera
    // aparición (no nula, no 0) de cada ticker es la del año más reciente disponible.
    const modelPriceMap = new Map<string, number>();
    for (const r of [...refPrices, ...bankRefPrices]) {
      const k = normTicker(r.ticker);
      if (r.sharePrice != null && r.sharePrice !== 0 && !modelPriceMap.has(k)) {
        modelPriceMap.set(k, r.sharePrice);
      }
    }

    // ei: UPPER(ticker) → { country, industry } (match case-insensitive).
    const eiMap = new Map<string, { country: string | null; industry: string | null }>();
    for (const e of empresas) {
      if (!e.tickerBloomberg) continue;
      eiMap.set(normTicker(e.tickerBloomberg), {
        country:  e.countryRisk   || null,
        industry: e.industriaGics || null,
      });
    }
    const eiFor = (ticker: string) => eiMap.get(normTicker(ticker)) ?? { country: null, industry: null };

    // financials: (ticker, year) → company model values (already in consensus/1000 scale).
    // fxConsensus convierte la moneda del modelo a la del consenso (no-op si es null).
    type CompanyFin = {
      revenue: number | null; ebitda: number | null; netIncome: number | null; sharePrice: number | null; fxConsensus: number | null;
      sharesOut: number | null; fxEop: number | null; marketCap: number | null; netDebt: number | null;
    };
    const finMap = new Map<string, CompanyFin>();
    for (const f of financials) {
      finMap.set(`${f.ticker}::${f.year}`, {
        revenue:     f.revenue     ?? null,
        ebitda:      f.ebitda      ?? null,
        netIncome:   f.netIncome   ?? null,
        sharePrice:  f.sharePrice  ?? null,
        fxConsensus: f.fxConsensus ?? null,
        sharesOut:   f.sharesOut   ?? null,
        fxEop:       f.fxEop       ?? null,
        marketCap:   f.marketCap   ?? null,
        netDebt:     f.netDebt     ?? null,
      });
    }

    // bankFinancials: (ticker, year) → raw bank model values (divided by 1000 below)
    type BankFin = { revenue: number | null; netIncome: number | null; sharePrice: number | null; shares: number | null; marketCap: number | null };
    const bankFinMap = new Map<string, BankFin>();
    for (const f of bankFinancials) {
      bankFinMap.set(`${f.ticker}::${f.year}`, {
        revenue:    f.revenue              ?? null,
        netIncome:  f.controllingNetIncome ?? null,
        sharePrice: f.sharePrice           ?? null,
        shares:     f.shares               ?? null,
        marketCap:  f.marketCap            ?? null,
      });
    }

    // Múltiplos por año: year1FY/year2FY son siempre proyectados (≥ año actual), así que —
    // igual que enrich() en los explorers — con cotización viva el market cap se re-marca
    // (has_series → market cap Bloomberg; si no, px_last × acciones); sin cotización se cae al
    // market_cap del modelo. Financials en la escala cruda del modelo (sin fxConsensus ni
    // ÷1000): los múltiplos son adimensionales.
    const companyMultiples = (fin: CompanyFin | undefined, live: LiveQuote | null, hasSeries: boolean) => {
      if (!fin) return { evEbitda: null, pe: null };
      const mcap = companyEffMarketCap(fin, live, hasSeries);
      return {
        evEbitda: companyEvEbitda(mcap, fin.netDebt, fin.ebitda),
        pe:       companyPe(mcap, fin.netIncome),
      };
    };
    const bankMultiples = (fin: BankFin | undefined, livePrice: number | null) => {
      if (!fin) return { evEbitda: null, pe: null };
      return { evEbitda: null, pe: bankPe(bankEffMarketCap(fin, livePrice), fin.netIncome) };
    };

    // consensus: (TICKER, METRIC, period) → value (deduplicated, first = latest).
    // Claves normalizadas a UPPER → match case-insensitive contra los tickers de los headers.
    const conMap  = new Map<string, number>();
    const seenCon = new Set<string>();
    for (const r of consensusRows) {
      const key = `${normTicker(r.ticker)}::${r.metric.toUpperCase()}::${r.period}`;
      if (!seenCon.has(key)) {
        seenCon.add(key);
        conMap.set(key, r.value);
      }
    }

    const companyRows: Omit<ConsensusCheckRow, "updateNote">[] = latestHeaders.map((h) => {
      const fin1 = finMap.get(`${h.ticker}::${year1FY}`);
      const fin2 = finMap.get(`${h.ticker}::${year2FY}`);
      const getCon = (metric: string, period: string) =>
        conMap.get(`${normTicker(h.ticker)}::${metric.toUpperCase()}::${period}`) ?? null;

      const live        = priceMap.get(normTicker(h.ticker)) ?? null;     // cotización más reciente (live)
      const price       = live?.price ?? null;
      const modelPrice  = modelPriceMap.get(normTicker(h.ticker))         // precio de referencia (mayor año ≤ year1FY)
                        ?? fin1?.sharePrice ?? fin2?.sharePrice ?? null;   // fallback: años proyectados
      const tp          = h.tp ?? null;
      const upside      = tp && price      ? tp / price      - 1 : null;  // vs precio actual
      const upsideModel = tp && modelPrice ? tp / modelPrice - 1 : null;  // upside del analista al hacer el modelo

      // Moneda convertida a la moneda del consenso (× fxConsensus por año). El detector de
      // escala (scaledConsensus) corre sobre la moneda ya convertida → alinea bien cualquier
      // divisa, no sólo las ≈1000× (CLP).
      const moneda = {
        rev1FY:    applyFx(fin1?.revenue,   fin1?.fxConsensus),
        rev2FY:    applyFx(fin2?.revenue,   fin2?.fxConsensus),
        ebitda1FY: applyFx(fin1?.ebitda,    fin1?.fxConsensus),
        ebitda2FY: applyFx(fin2?.ebitda,    fin2?.fxConsensus),
        ni1FY:     applyFx(fin1?.netIncome, fin1?.fxConsensus),
        ni2FY:     applyFx(fin2?.netIncome, fin2?.fxConsensus),
      };
      const rawConsensus = {
        rev1FY:    getCon("REVENUE",    String(year1FY)),
        rev2FY:    getCon("REVENUE",    String(year2FY)),
        ebitda1FY: getCon("EBITDA",     String(year1FY)),
        ebitda2FY: getCon("EBITDA",     String(year2FY)),
        ni1FY:     getCon("NET_INCOME", String(year1FY)),
        ni2FY:     getCon("NET_INCOME", String(year2FY)),
      };
      const m1 = companyMultiples(fin1, live, h.hasSeries);
      const m2 = companyMultiples(fin2, live, h.hasSeries);

      return {
        ticker:     h.ticker,
        updateDate: h.updateDate.toISOString().slice(0, 10),
        analyst:    h.analyst ?? null,
        recc:       h.recc   ?? null,
        tp,
        upside,
        upsideModel,
        thesis:     h.thesis ?? null,
        ...eiFor(h.ticker),
        currency:   h.currency ?? null,
        unit:       h.unit     ?? null,
        moneda,
        consensus: scaledConsensus(moneda, rawConsensus),
        multiples: { evEbitda1FY: m1.evEbitda, evEbitda2FY: m2.evEbitda, pe1FY: m1.pe, pe2FY: m2.pe },
      };
    });

    // Bank model values are stored raw; divide by 1000 so they share the company
    // "Moneda" scale (consensus is divided by 1000 on the client). Banks have no EBITDA.
    const k1000 = (v: number | null | undefined): number | null => (v == null ? null : v / 1000);

    const bankRows: Omit<ConsensusCheckRow, "updateNote">[] = latestBankHeaders.map((h) => {
      const fin1 = bankFinMap.get(`${h.ticker}::${year1FY}`);
      const fin2 = bankFinMap.get(`${h.ticker}::${year2FY}`);
      const getCon = (metric: string, period: string) =>
        conMap.get(`${normTicker(h.ticker)}::${metric.toUpperCase()}::${period}`) ?? null;

      const price       = priceMap.get(normTicker(h.ticker))?.price ?? null;  // px_last más reciente (live)
      const modelPrice  = modelPriceMap.get(normTicker(h.ticker))         // precio de referencia (mayor año ≤ year1FY)
                        ?? fin1?.sharePrice ?? fin2?.sharePrice ?? null;   // fallback: años proyectados
      const tp          = h.tp ?? null;
      const upside      = tp && price      ? tp / price      - 1 : null;  // vs precio actual
      const upsideModel = tp && modelPrice ? tp / modelPrice - 1 : null;  // upside del analista al hacer el modelo

      const moneda = {
        rev1FY:    k1000(fin1?.revenue),
        rev2FY:    k1000(fin2?.revenue),
        ebitda1FY: null,
        ebitda2FY: null,
        ni1FY:     k1000(fin1?.netIncome),
        ni2FY:     k1000(fin2?.netIncome),
      };
      const rawConsensus = {
        rev1FY:    getCon("REVENUE",    String(year1FY)),
        rev2FY:    getCon("REVENUE",    String(year2FY)),
        ebitda1FY: getCon("EBITDA",     String(year1FY)),
        ebitda2FY: getCon("EBITDA",     String(year2FY)),
        ni1FY:     getCon("NET_INCOME", String(year1FY)),
        ni2FY:     getCon("NET_INCOME", String(year2FY)),
      };
      const m1 = bankMultiples(fin1, price);
      const m2 = bankMultiples(fin2, price);

      return {
        ticker:     h.ticker,
        updateDate: h.updateDate.toISOString().slice(0, 10),
        analyst:    h.analyst ?? null,
        recc:       h.recc   ?? null,
        tp,
        upside,
        upsideModel,
        thesis:     h.thesis ?? null,
        ...eiFor(h.ticker),
        currency:   h.currency ?? null,
        unit:       h.unit     ?? null,
        moneda,
        consensus: scaledConsensus(moneda, rawConsensus),
        multiples: { evEbitda1FY: m1.evEbitda, evEbitda2FY: m2.evEbitda, pe1FY: m1.pe, pe2FY: m2.pe },
      };
    });

    // Ocultas por el admin (estimates_hidden). El filtro va acá y no en el cliente: un
    // usuario no-admin no debe recibir los números, no basta con no pintarlos. Si la tabla
    // todavía no existe (antes del db push) la vista sigue funcionando sin ocultar nada.
    const [admin, hiddenRows, noteRows] = await Promise.all([
      isAdmin(),
      prisma.estimatesHidden.findMany({ select: { ticker: true } }).catch(() => []),
      // Comentarios de actualización: la tabla es chica (uno por versión comentada).
      prisma.modelUpdateNote.findMany({ select: { kind: true, ticker: true, updateDate: true, note: true, updatedBy: true, updatedAt: true } }).catch(() => []),
    ]);
    const hiddenSet = new Set(hiddenRows.map((h) => normTicker(h.ticker)));
    const noteKey = (kind: string, ticker: string, date: string) => `${kind}|${normTicker(ticker)}|${date}`;
    const notes = new Map(noteRows.map((n) => [
      noteKey(n.kind, n.ticker, n.updateDate.toISOString().slice(0, 10)),
      { note: n.note, updatedBy: n.updatedBy, updatedAt: n.updatedAt.toISOString() },
    ]));
    const withNote = (kind: "company" | "bank") => (r: Omit<ConsensusCheckRow, "updateNote">): ConsensusCheckRow =>
      ({ ...r, updateNote: notes.get(noteKey(kind, r.ticker, r.updateDate)) ?? null });
    const rows = [...companyRows.map(withNote("company")), ...bankRows.map(withNote("bank"))]
      .map((r) => ({ ...r, hidden: hiddenSet.has(normTicker(r.ticker)) }))
      .filter((r) => admin || !r.hidden);

    return NextResponse.json({ rows, year1FY, year2FY, pricesAsOf } satisfies ConsensusCheckPayload);
  } catch (e) {
    console.error("[consensus-check]", e);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
