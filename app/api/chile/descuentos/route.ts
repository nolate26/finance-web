import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normBBG } from "@/lib/bbg";
import { yf, fetchPrice } from "@/lib/yahooPrice";
import { fixYahooTicker } from "@/lib/yahooTickerFixes";
import { loadFichaFunds, qKey } from "@/lib/ssFichaModel";
import { bbgToYahoo, type DctoListed, type DescuentosPayload } from "@/lib/descuentos";
import { GET as ssGET, type SsV1Payload, type SsV1Company } from "@/app/api/chile/stock-selection-v1/route";

export const dynamic = "force-dynamic";

// Descuento de holdings: participaciones de dcto_* (macro SubirDcto) + precio, retornos,
// acciones y deuda de cada papel. Lo que está en Stock Selection sale de SU endpoint, así que
// los números (overrides incluidos) son los mismos. Lo que no está ahí (Nexans, EnelGxCh) se
// arma acá con las mismas fuentes: Yahoo, ticker_return_snapshot y la ficha.
//
// dcto_* es una foto sin trimestre: ?fy=&q= cambia las fichas, no las participaciones.

const num = (v: unknown): number | null => (v == null ? null : Number(v));
/** Yahoo cotiza Londres y Johannesburgo en centavos ("GBp", "ZAc"). */
const major = (price: number | null, ccy: string | null): [number | null, string | null] =>
  ccy === "GBp" ? [price && price / 100, "GBP"] : ccy === "ZAc" ? [price && price / 100, "ZAR"] : [price, ccy];

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const withPrices = sp.get("withPrices") === "true";
  try {
    const headers = await prisma.dctoHeader.findMany({
      include: { holding: true, stakes: { orderBy: { stakeOrder: "asc" } } },
      orderBy: { ticker: "asc" },
    });

    // Papeles listados: los holdings y sus filiales públicas (el nombre del stake es su ticker).
    const intlShares = new Map<string, number>();
    const stakeCcy = new Map<string, string>();
    const listed = new Set<string>();
    for (const h of headers) {
      const hk = normBBG(h.ticker); if (hk) listed.add(hk);
      for (const s of h.stakes) {
        const k = s.isPrivate ? null : normBBG(s.name);
        if (!k) continue;
        listed.add(k); stakeCcy.set(k, s.ccy);
        if (s.intlShares != null) intlShares.set(k, Number(s.intlShares));
      }
    }
    const tickers = [...listed];

    const url = new URL("/api/chile/stock-selection-v1", request.url);
    url.searchParams.set("only", tickers.join(",") || "-");
    if (withPrices) url.searchParams.set("withPrices", "true");
    for (const p of ["fy", "q"]) { const v = sp.get(p); if (v) url.searchParams.set(p, v); }

    const [ssRes, maestra, retRows, bankRows] = await Promise.all([
      ssGET(new NextRequest(url)),
      prisma.empresasIndustriasV2.findMany({
        where: { tickerBloomberg: { in: tickers.map((t) => `${t} EQUITY`) } },
        select: { tickerBloomberg: true, nombreChile: true, nombreLatam: true, yahooFinanceTicker: true, moneda: true },
      }),
      prisma.tickerReturnSnapshot.findMany({ where: { tickerBBG: { in: tickers } } }),
      prisma.bankFichaStatement.findMany({ distinct: ["ticker"], select: { ticker: true } }),
    ]);
    if (!ssRes.ok) throw new Error(`Stock Selection respondió ${ssRes.status}`);
    const ss = (await ssRes.json()) as SsV1Payload;

    const master = new Map(maestra.map((m) => [normBBG(m.tickerBloomberg), m]));
    const rets = new Map(retRows.map((r) => [normBBG(r.tickerBBG), r]));
    const banks = new Set(bankRows.map((b) => normBBG(b.ticker)));
    const ssBy = new Map<string, SsV1Company>();
    for (const c of ss.companies) for (const t of [c.tickerBBG, ...c.series.map((s) => s.bbg)]) { const k = normBBG(t); if (k) ssBy.set(k, c); }

    // La ficha sólo hace falta para lo que no está en Stock Selection y no trae sus acciones.
    const funds = tickers.some((t) => !ssBy.has(t) && !intlShares.has(t)) ? await loadFichaFunds() : null;
    const nKey = qKey(ss.selFy, ss.selQ);

    const build = async (t: string): Promise<[string, DctoListed]> => {
      const m = master.get(t), c = ssBy.get(t), r = rets.get(t);
      const base = {
        bbg: t, name: m?.nombreChile?.trim() || m?.nombreLatam || t, bank: banks.has(t),
        retMonth: r?.retMonth ?? null, retYtd: r?.retYtd ?? null, retYear: r?.retYear ?? null, ret5y: r?.ret5y ?? null,
      };
      if (c) {
        const own = c.dual ? c.series.find((s) => normBBG(s.bbg) === t) : c.series[0];
        return [t, {
          ...base, price: own?.price ?? null, priceCcy: own?.currency ?? null,
          mcap: c.series.flatMap((s) => (s.price != null && s.shares != null && s.currency ? [{ value: s.price * s.shares, ccy: s.currency }] : [])),
          debt: c.debtN, debtCcy: c.ssCurrency,
          debtSource: c.debtN == null ? null : c.ssBlock === false ? "balance" : "ss",
        }];
      }
      const yahoo = fixYahooTicker(m?.yahooFinanceTicker ?? null) ?? bbgToYahoo(t);
      const [pd, quote] = withPrices && yahoo
        ? await Promise.all([fetchPrice(yahoo), m ? null : yf.quote(yahoo).catch(() => null)])
        : [null, null];
      const [price, ccy] = major(pd?.price ?? null, pd?.currency ?? null);
      const priceCcy = ccy ?? (price == null ? null : m?.moneda ?? stakeCcy.get(t) ?? null);
      const f = funds?.get(t);
      const sh = f?.metrics.get("shares");
      const shares = intlShares.get(t) ?? sh?.get(nKey) ?? (sh?.size ? sh.get(Math.max(...sh.keys()))! : null);
      const debt = f?.metrics.get("debt")?.get(nKey) ?? null;
      return [t, {
        ...base, name: m ? base.name : quote?.longName ?? quote?.shortName ?? t, price, priceCcy,
        mcap: price != null && shares != null && priceCcy ? [{ value: price * shares, ccy: priceCcy }] : [],
        debt, debtCcy: f?.currency ?? null, debtSource: debt == null ? null : f?.ssBlock ? "ss" : "balance",
      }];
    };
    const byTicker = new Map(await Promise.all(tickers.map(build)));

    // Cruces contra el USD de toda moneda que no sea CLP / USD.
    const ccys = new Set<string>([
      ...headers.flatMap((h) => h.stakes.map((s) => s.ccy)),
      ...[...byTicker.values()].flatMap((l) => l.mcap.map((p) => p.ccy)),
    ]);
    const cross: DescuentosPayload["cross"] = {};
    await Promise.all([...ccys].filter((c) => c !== "CLP" && c !== "USD").map(async (c) => {
      cross[c] = await yf.quote(`${c}USD=X`).then((q) => q?.regularMarketPrice ?? null).catch(() => null);
    }));

    const payload: DescuentosPayload = {
      withPrices, periods: ss.periods, selFy: ss.selFy, selQ: ss.selQ, periodN: ss.periodN, fx: ss.fx, cross,
      returnsAsOf: ss.returnsAsOf,
      holdings: headers.map((h) => {
        const field = (re: RegExp) => num(h.holding.find((x) => re.test(x.field))?.value);
        return {
          ticker: h.ticker, listed: byTicker.get(normBBG(h.ticker)!)!, updatedAt: h.updatedAt.toISOString(),
          avg5y: field(/discount l5y/i), upper: field(/upper/i), lower: field(/lower/i),
          stakes: h.stakes.map((s) => ({
            name: s.name, pct: Number(s.pct), ccy: s.ccy, isPrivate: s.isPrivate,
            listed: s.isPrivate ? null : byTicker.get(normBBG(s.name)!) ?? null,
            equity: num(s.equity), debt: num(s.dfnLtm),
          })),
        };
      }),
    };
    return NextResponse.json(payload);
  } catch (e) {
    console.error("[descuentos]", e);
    return NextResponse.json({ error: "Internal server error", details: String(e) }, { status: 500 });
  }
}
