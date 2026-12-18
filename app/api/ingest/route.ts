import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { normalizeTicker } from '@/lib/issuer';
import { normBBG } from '@/lib/bbg';
import { AGG_TICKER_LIST } from '@/lib/ssReturnTickers';
import { notify } from '@/lib/notify';
import { previousHeader } from '@/lib/modelRevision';
import { missingFromMaster, masterMissingMessage } from '@/lib/masterTickers';
import { invalidateServerCache } from '@/lib/serverCache';
// ❌ ELIMINADO: import { table } from 'console'; (Esto rompe la API en producción)

// createMany necesita que todas las filas tengan el mismo set de claves:
// rellenamos con null las que falten en alguna fila del payload.
// Además así sale un solo INSERT multi-fila, y Postgres asigna los id en el
// orden del array → los lectores que hacen orderBy:{id:"asc"} sobre los KPIs
// (app/api/companies/[ticker]/model|bank-model) conservan el orden de la planilla.
function normalizeRows(rows: Record<string, any>[]): any[] {
  const keys = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) keys.add(k);
  return rows.map((r) => {
    const out: Record<string, any> = {};
    for (const k of keys) out[k] = r[k] ?? null;
    return out;
  });
}

// Replica el "último gana" del loop de upsert ante claves repetidas:
// createMany explotaría contra el índice único.
function dedupeBy<T>(rows: T[], key: (r: T) => string): T[] {
  const map = new Map<string, T>();
  for (const r of rows) map.set(key(r), r);
  return [...map.values()];
}

// Ticker canónico (UPPER + espacios colapsados) en las tablas del deep-dive. Bloomberg
// manda "ENAEX CI Equity" y las rutas de lectura comparan por igualdad contra el ticker
// normalizado (ver lib/issuer.ts): sin esto la carga del 2026-09-11 quedó en otra
// capitalización y el deep-dive siguió leyendo el precio de agosto.
function withCanonicalTicker(rows: Record<string, any>[]): any[] {
  return rows.map((r) => (r.ticker == null ? r : { ...r, ticker: normalizeTicker(String(r.ticker)) }));
}

// Booleano tolerante para flags que vienen de Excel/VBA. La macro manda `true`/`false` JSON,
// pero una celda leída como texto llega "TRUE" o, en Excel en español, "VERDADERO"; y una
// macro vieja no manda nada → false. Todo lo que no sea un sí explícito es false.
function toBool(v: unknown): boolean {
  if (v === true || v === 1) return true;
  if (typeof v === 'string') return ['true', '1', 'verdadero', 'si', 'sí', 'yes'].includes(v.trim().toLowerCase());
  return false;
}

// Día calendario del payload → 'YYYY-MM-DD'. Las series de market están guardadas a
// medianoche (timestamp sin zona); tomar el día literal del string evita que un
// "2026-11-20T00:00:00" sin zona, parseado en otra TZ, caiga en otra hora y no calce
// con la PK (duplicaría el día en vez de sobrescribirlo).
function dayKey(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  const d = new Date(v as string | number);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

// Series históricas de market (Macro_to_db.py). Desde 2026-12 las cargas son
// INCREMENTALES: cada corrida re-manda los últimos ~45 días de cada serie, con valores
// revisados (FAO y otros mensuales se publican con atraso). Por eso es UPSERT que
// SOBRESCRIBE: skipDuplicates dejaba el primer valor para siempre, y un replace de tabla
// borraría la historia que ya no viene en el payload.
const MARKET_SERIES = {
  PeHistorico:        { table: '"PeHistorico"',        keys: ['indice'],             value: 'peValue', column: '"peValue"' },
  MacroHistorico:     { table: '"MacroHistorico"',     keys: ['pais', 'indicador'],  value: 'valor',   column: 'valor' },
  CommodityHistorico: { table: '"CommodityHistorico"', keys: ['commodity'],          value: 'precio',  column: 'precio' },
} as const;
type MarketSeries = keyof typeof MARKET_SERIES;

async function upsertMarketSeries(name: MarketSeries, rows: Record<string, any>[]) {
  const cfg = MARKET_SERIES[name];
  const parsed = rows.map((r) => ({
    date:  dayKey(r.date),
    keys:  cfg.keys.map((k) => (r[k] == null ? '' : String(r[k]).trim())),
    value: numOrNull(r[cfg.value]),
  }));
  const valid = dedupeBy(
    parsed.filter((r) => r.date && r.keys.every(Boolean)),
    (r) => `${r.date}|${r.keys.join('|')}`,
  );
  const skipped = rows.length - parsed.filter((r) => r.date && r.keys.every(Boolean)).length;

  // Un solo INSERT … SELECT unnest() por lote: 3-4 parámetros (arrays) sin importar
  // cuántas filas. Lotes de 10k para que la primera corrida (historia completa) no arme
  // un statement gigante. Todo en una transacción: o entra el payload entero o nada.
  const keyCols = cfg.keys.map((k) => `"${k}"`).join(', ');
  const sql =
    `INSERT INTO ${cfg.table} (date, ${keyCols}, ${cfg.column})
     SELECT d::timestamp, ${cfg.keys.map((_, i) => `k${i}`).join(', ')}, v
       FROM unnest($1::text[], ${cfg.keys.map((_, i) => `$${i + 2}::text[]`).join(', ')}, $${cfg.keys.length + 2}::float8[])
            AS t(d, ${cfg.keys.map((_, i) => `k${i}`).join(', ')}, v)
     ON CONFLICT (date, ${keyCols}) DO UPDATE SET ${cfg.column} = EXCLUDED.${cfg.column}`;
  const CHUNK = 10_000;
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < valid.length; i += CHUNK) {
      const part = valid.slice(i, i + CHUNK);
      await tx.$executeRawUnsafe(
        sql,
        part.map((r) => r.date),
        ...cfg.keys.map((_, k) => part.map((r) => r.keys[k])),
        part.map((r) => r.value),
      );
    }
  }, { timeout: 120_000 });

  const dates = valid.map((r) => r.date as string).sort();
  return {
    success: true,
    message: `${name}: ${valid.length} filas upsert (${dates[0] ?? '—'} → ${dates[dates.length - 1] ?? '—'})` +
      (skipped ? `, ${skipped} descartadas por falta de fecha o clave.` : '.'),
    written: valid.length,
    skipped,
  };
}

// Series del deep-dive (companies_to_db.py). La fecha es la ETIQUETA del período (el
// viernes de la semana o el fin de mes), aunque se corra a mitad de período: una corrida
// del lunes 14-12 crea las filas del 18-12 y del 31-12 con el dato del 14-12. Por eso es
// UPSERT que SOBRESCRIBE: con skipDuplicates la primera corrida del período congelaba
// ese valor parcial para siempre. El script re-manda desde el inicio del mes de la última
// carga. Las columnas date son DATE (sin hora). Una transacción por request.
const COMPANY_SERIES = {
  ValuationHistory: {
    table: 'valuation_history', keys: [] as string[],
    values: [
      { field: 'peFwd',       column: '"peFwd"',       required: false },
      { field: 'evEbitdaFwd', column: '"evEbitdaFwd"', required: false },
      { field: 'pbv',         column: 'pbv',           required: false },
      { field: 'roeFwd',      column: '"roeFwd"',      required: false },
    ],
  },
  ConsensusEstimate: {
    table: 'consensus_estimates', keys: ['metric', 'period'],
    values: [{ field: 'value', column: 'value', required: true }],
  },
  PriceVsEarnings: {
    table: 'price_vs_earnings', keys: [] as string[],
    values: [
      { field: 'pxLast', column: '"pxLast"', required: true },
      { field: 'ni1bf',  column: 'ni1bf',    required: false },
    ],
  },
} as const;
type CompanySeries = keyof typeof COMPANY_SERIES;

async function upsertCompanySeries(name: CompanySeries, rows: Record<string, any>[]) {
  const cfg = COMPANY_SERIES[name];
  const parsed = rows.map((r) => ({
    // Ticker canónico (UPPER, ver withCanonicalTicker): los reads del deep-dive son exact-match.
    ticker: r.ticker == null ? '' : normalizeTicker(String(r.ticker)),
    date:   dayKey(r.date),
    keys:   cfg.keys.map((k) => (r[k] == null ? '' : String(r[k]).trim())),
    values: cfg.values.map((v) => numOrNull(r[v.field])),
  }));
  // Sin clave o sin un valor NOT NULL (consensus.value, pve.pxLast) la fila no se puede
  // guardar: antes hacía fallar el createMany entero; ahora se descarta y se informa.
  const ok = parsed.filter(
    (r) => r.ticker && r.date && r.keys.every(Boolean) && cfg.values.every((v, i) => !v.required || r.values[i] !== null),
  );
  const valid = dedupeBy(ok, (r) => `${r.ticker}|${r.date}|${r.keys.join('|')}`);
  const skipped = rows.length - ok.length;

  const keyCols = ['ticker', 'date', ...cfg.keys].map((k) => `"${k}"`);
  const valCols = cfg.values.map((v) => v.column);
  const n = cfg.keys.length;
  const aliases = ['t', 'd', ...cfg.keys.map((_, i) => `k${i}`), ...cfg.values.map((_, i) => `v${i}`)];
  const casts = ['text[]', 'date[]', ...cfg.keys.map(() => 'text[]'), ...cfg.values.map(() => 'float8[]')];
  const sql =
    `INSERT INTO ${cfg.table} (${[...keyCols, ...valCols].join(', ')})
     SELECT ${aliases.join(', ')}
       FROM unnest(${casts.map((c, i) => `$${i + 1}::${c}`).join(', ')}) AS u(${aliases.join(', ')})
     ON CONFLICT (${keyCols.join(', ')}) DO UPDATE SET ${valCols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`;

  const CHUNK = 10_000;
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < valid.length; i += CHUNK) {
      const part = valid.slice(i, i + CHUNK);
      await tx.$executeRawUnsafe(
        sql,
        part.map((r) => r.ticker),
        part.map((r) => r.date),
        ...Array.from({ length: n }, (_, k) => part.map((r) => r.keys[k])),
        ...cfg.values.map((_, k) => part.map((r) => r.values[k])),
      );
    }
  }, { timeout: 120_000 });

  const dates = valid.map((r) => r.date as string).sort();
  return {
    success: true,
    message: `${name}: ${valid.length} filas upsert (${dates[0] ?? '—'} → ${dates[dates.length - 1] ?? '—'})` +
      (skipped ? `, ${skipped} descartadas (sin ticker, fecha, clave o valor obligatorio).` : '.'),
    written: valid.length,
    skipped,
  };
}

// Tablas snapshot: cada corrida trae la foto COMPLETA → se reemplaza la tabla entera.
// Todas las filas llevan el mismo snapshotDate (el front lee "la foto más reciente").
// Un payload vacío no borra nada. Ojo: el script tiene que mandar cada snapshot en UN
// solo request; si lo partiera en lotes, cada lote borraría el anterior.
const SNAPSHOT_TABLES = ['EquityCompsSnapshot', 'MacroForecasts', 'CommodityForecasts'] as const;
type SnapshotTable = (typeof SNAPSHOT_TABLES)[number];

async function replaceSnapshot(name: SnapshotTable, rows: Record<string, any>[]) {
  if (rows.length === 0) {
    return NextResponse.json({ error: `${name}: payload sin filas. No se borró la foto vigente.` }, { status: 400 });
  }
  const snapshotDate = new Date();
  const data = normalizeRows(rows.map(({ id: _id, ...r }) => ({ snapshotDate, ...r })));
  const ops = {
    EquityCompsSnapshot: () => [prisma.equityCompsSnapshot.deleteMany({}), prisma.equityCompsSnapshot.createMany({ data })],
    MacroForecasts:      () => [prisma.macroForecasts.deleteMany({}),      prisma.macroForecasts.createMany({ data })],
    CommodityForecasts:  () => [prisma.commodityForecasts.deleteMany({}),  prisma.commodityForecasts.createMany({ data })],
  }[name]();
  const [{ count: deleted }] = (await prisma.$transaction(ops)) as { count: number }[];
  return NextResponse.json({
    success: true,
    message: `${name} reemplazada: ${deleted} filas borradas, ${data.length} escritas.`,
    replaced: deleted,
    written: data.length,
  });
}

// Tablas dadas de baja en la limpieza de la BDD (2026-11). Se responden con 410 y un
// mensaje explícito, para que el script de Python que todavía las mande lo diga en su log
// en vez de un "no reconocida" que parece un typo. Respaldo de los datos en backups/.
const RETIRED_TABLES: Record<string, string> = {
  LastRun:                'last_run se eliminó (nunca tuvo datos).',
  LatamEquitySnapshot:    'latam_equity_snapshots se eliminó junto con la vista Perf. Attribution de LatAm.',
  BetaSensitivity:        'beta_sensitivity se eliminó junto con la vista Beta Exposure.',
  CompanyIsin:            'company_isins se reemplazó por security_aliases; los nombres nuevos se dan de alta desde el track record (Add Recommendation) o en Admin Issues.',
  StockSelectionV1:       'stock_selection_v1 se eliminó: los fundamentales de Stock Selection salen de las fichas (macro SubirFicha → /api/ficha/ingest).',
  TotalReturnIndex:       'total_return_index se eliminó: los retornos salen de TickerReturnSnapshot (también el deep-dive).',
};

// Toda carga invalida la caché de lecturas caras (lib/serverCache): /api/commodities,
// /api/economia. Se vacía DESPUÉS de escribir para que una visita concurrente no vuelva
// a cachear la foto vieja.
export async function POST(request: Request) {
  try {
    return await ingest(request);
  } finally {
    invalidateServerCache();
  }
}

async function ingest(request: Request) {
  // Declaramos la variable afuera para que sobreviva si ocurre un error
  let tableName = 'Desconocida';

  try {
    const data = await request.json();
    const { table, rows } = data;

    // 1. Validamos que al menos venga el nombre de la tabla
    if (!table) {
      return NextResponse.json({ error: 'Payload inválido: Falta la tabla' }, { status: 400 });
    }
    if (RETIRED_TABLES[table]) {
      return NextResponse.json({ error: `Tabla ${table} dada de baja: ${RETIRED_TABLES[table]} Quitarla del script.` }, { status: 410 });
    }

    // 2. Hacemos la excepción para nuestro modelo de Excel
  if (table !== 'AnalystModel' && table !== 'BankModel' && (!rows || !Array.isArray(rows))) {
      return NextResponse.json({ error: 'Payload inválido: Faltan las rows' }, { status: 400 });
    }

    // Guardamos el nombre real para el log
    tableName = table;

    switch (table) {
      // --- TABLAS DE MARKET ---
      // Series históricas: upsert que sobrescribe (cargas incrementales, ver MARKET_SERIES).
      case 'PeHistorico':
      case 'CommodityHistorico':
      case 'MacroHistorico':
        return NextResponse.json(await upsertMarketSeries(table, rows));

      // Fotos completas: reemplazo total de la tabla.
      case 'EquityCompsSnapshot':
      case 'MacroForecasts':
      case 'CommodityForecasts':
        return await replaceSnapshot(table, rows);

      // Con cargas incrementales el script lo calcula sobre ~45 días: ya no sirve. El
      // resumen de P/E sale de PeHistorico (api/economia y la vista ai). Se responde OK
      // sin escribir para que el script no falle mientras lo siga mandando.
      case 'PeSummarySnapshot':
        return NextResponse.json({
          success: true,
          ignored: true,
          message: 'PeSummarySnapshot se ignora: el resumen de P/E se calcula desde PeHistorico. Se puede quitar del script.',
        });

      // --- TABLAS DE FONDOS Y UNIVERSO ---
      case 'FundPortfolioWeights':
        await prisma.fundPortfolioWeight.createMany({ data: rows, skipDuplicates: true });
        break;
      case 'PerformanceAttribution':
        await prisma.performanceAttribution.createMany({ data: rows, skipDuplicates: true });
        break;
      // Performance attribution de los fondos de Brasil (pa_brasil_to_db.py, en la PC del usuario): cada payload trae
      // el Excel COMPLETO de un mes → se reemplaza cada (fecha, fondo). Una fila inválida
      // rechaza todo el envío: una tabla de sectores a medias es peor que no cargarla.
      case 'BzPerformanceAttribution': {
        const bps = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        const bzRows = (rows as any[]).map((r) => ({
          reportDate:  new Date(r.reportDate),
          fund:        String(r.fund ?? '').trim(),
          period:      String(r.period ?? ''),
          section:     String(r.section ?? ''),
          rank:        Number(r.rank),
          label:       String(r.label ?? '').trim(),
          officialBps: bps(r.officialBps),
          ibovBps:     bps(r.ibovBps),
          diffBps:     bps(r.diffBps),
          sourceFile:  r.sourceFile ?? null,
        }));
        const invalid = bzRows.findIndex(
          (r) =>
            isNaN(r.reportDate.getTime()) || !r.fund || !r.label || !Number.isInteger(r.rank) ||
            !['MTD', 'YTD'].includes(r.period) ||
            !['sector', 'total', 'best', 'worst'].includes(r.section) ||
            r.officialBps === null,
        );
        if (bzRows.length === 0 || invalid >= 0) {
          return NextResponse.json(
            {
              error: bzRows.length === 0
                ? 'Payload sin filas. No se borró nada.'
                : `Fila ${invalid + 1} inválida: ${JSON.stringify(rows[invalid])}. No se escribió nada.`,
            },
            { status: 400 },
          );
        }
        const reports = dedupeBy(
          bzRows.map(({ reportDate, fund }) => ({ reportDate, fund })),
          (r) => `${r.reportDate.toISOString()}|${r.fund}`,
        );
        const [{ count: bzReplaced }] = await prisma.$transaction([
          prisma.bzPerformanceAttribution.deleteMany({ where: { OR: reports } }),
          prisma.bzPerformanceAttribution.createMany({ data: bzRows }),
        ]);
        return NextResponse.json({
          success: true,
          message: `Attribution Brasil ${reports.map((r) => `${r.fund} ${r.reportDate.toISOString().slice(0, 10)}`).join(', ')}: ${bzReplaced} filas reemplazadas, ${bzRows.length} escritas.`,
          replaced: bzReplaced,
          written: bzRows.length,
        });
      }
      // 'ProyeccionesFinancieras' se eliminó (2026-11-18): las proyecciones salen de los
      // modelos del analista (AnalystModel / BankModel). Un envío viejo cae en el default (400).
      // Excel de rentabilidades (rentabilidades_to_db.py): cada payload trae el informe
      // COMPLETO de una o más fechas → se borran esas fechas y se reinsertan. Así re-subir
      // un Excel corregido lo pisa, en vez de que skipDuplicates lo ignore en silencio.
      // El script manda un Excel por request; partirlo en lotes borraría el lote anterior.
      case 'MonedaFundReturns': {
        const fundRows = dedupeBy(
          normalizeRows(
            (rows as any[]).map((r) => ({
              ...r,
              reportDate: r.reportDate ? new Date(r.reportDate) : null,
            })),
          ).filter(
            (r) => r.reportDate && !isNaN(r.reportDate.getTime()) && r.familia && r.currency && r.fund,
          ),
          (r) => `${r.reportDate.toISOString()}|${r.familia}|${r.currency}|${r.fund}`,
        );
        if (fundRows.length === 0) {
          return NextResponse.json(
            { error: 'Ninguna fila válida (faltan reportDate, familia, currency o fund). No se borró nada.' },
            { status: 400 },
          );
        }
        const dates = [...new Set(fundRows.map((r) => r.reportDate.toISOString()))].map((d) => new Date(d));
        const [{ count: replaced }] = await prisma.$transaction([
          prisma.monedaFundReturn.deleteMany({ where: { reportDate: { in: dates } } }),
          prisma.monedaFundReturn.createMany({ data: fundRows }),
        ]);
        return NextResponse.json({
          success: true,
          message: `Rentabilidades ${dates.map((d) => d.toISOString().slice(0, 10)).join(', ')}: ${replaced} filas reemplazadas, ${fundRows.length} escritas (de ${rows.length} recibidas).`,
          replaced,
          written: fundRows.length,
        });
      }
  
      case 'EmpresasIndustriasV2':         
        await prisma.empresasIndustriasV2.createMany({data: rows, skipDuplicates: true, });// Protege contra tickers duplicados                 
        break;
 



      case 'AnalystRecommendationHistory':
        await prisma.analystRecommendationHistory.createMany({ data: rows, skipDuplicates: true });
        break;


      // --- ACTUALIZACIONES DE TABLAS EXISTENTES ---
      case 'EmpresasIndustrias_Description':
        // Como es una actualización, usamos un bucle con updateMany
        // updateMany es seguro: si el ticker no existe, no hace nada y no rompe el servidor.
        for (const row of rows) {
          if (row.ticker_bloomberg && row.company_description) {
            // v2 guarda los tickers en MAYÚSCULAS → matcheamos con UPPER en ambos lados.
            // Solo rellenamos descripciones vacías en el destino (IS NULL OR = '').
            await prisma.empresasIndustriasV2.updateMany({
              where: {
                tickerBloomberg: row.ticker_bloomberg.toUpperCase(),
                OR: [{ companyDescription: null }, { companyDescription: "" }],
              },
              data: { companyDescription: row.company_description },
            });
          }
        }
        break;

      // El payload es SIEMPRE el snapshot completo de un (ticker, updateDate),
      // así que reemplazamos financials y KPIs enteros: 5 queries en vez de N.
      case 'BankModel': {
        const { header: bHeader, financials: bFinancials, kpis: bKpis } = data;

        if (!bHeader || !bFinancials) {
          return NextResponse.json(
            { error: 'Payload inválido: Faltan datos del modelo de banco' },
            { status: 400 }
          );
        }

        // El ticker se canoniza acá (trim + espacios colapsados + MAYÚSCULA). Es la misma
        // forma que usa empresas_industrias_v2, y es lo que permite que el deep-dive lo
        // encuentre: si entra "BCI CI Equity" queda huérfano de la maestra y el modelo se
        // vuelve inalcanzable desde la UI aunque los datos estén bien cargados.
        const bankTicker = normalizeTicker(bHeader.ticker);
        if (!bankTicker) {
          return NextResponse.json(
            { error: 'Payload inválido: el header del modelo de banco no trae ticker' },
            { status: 400 }
          );
        }
        // FK a la maestra (B6): se valida antes de escribir para devolver un mensaje accionable.
        if ((await missingFromMaster([bankTicker])).length) {
          return NextResponse.json({ error: masterMissingMessage([bankTicker]) }, { status: 400 });
        }

        const bankDate = new Date(bHeader.updateDate);
        const bankKey = { ticker: bankTicker, updateDate: bankDate };

        const bankFinRows = normalizeRows(
          bFinancials.map((f: any) => ({ ...bankKey, ...f }))
        );

        // Unicidad por (kpiName + kpiOrder): la planilla repite nombres como "Var %"
        // dentro de una sección, y a veces reinicia el contador de orden en sub-bloques.
        const bankKpiRows = normalizeRows(
          dedupeBy(
            (Array.isArray(bKpis) ? bKpis : []).map((k: any) => ({
              ...bankKey,
              year:        k.year,
              sectionName: k.sectionName,
              kpiName:     k.kpiName,
              kpiOrder:    k.kpiOrder,
              value:       k.value,
            })),
            (r) => `${r.year}|${r.sectionName}|${r.kpiName}|${r.kpiOrder}`
          )
        );

        // Solo se avisa por correo si esta versión (ticker, fecha) es nueva: re-subir la
        // misma planilla corrige datos pero no es un "modelo nuevo" para el equipo.
        const bankExisted = await prisma.bankHeader.findUnique({
          where: { ticker_updateDate: bankKey }, select: { ticker: true },
        });

        await prisma.$transaction(async (tx) => {
          // 1. Header — dentro del tx: financials y KPIs tienen FK contra él.
          await tx.bankHeader.upsert({
            where: { ticker_updateDate: bankKey },
            update: {
              recc:     bHeader.recc,
              tp:       bHeader.tp,
              analyst:  bHeader.analyst,
              currency: bHeader.currency,
              unit:     bHeader.unit,
              thesis:   bHeader.thesis,
              link:     bHeader.link
            },
            create: {
              ...bankKey,
              recc:       bHeader.recc,
              tp:         bHeader.tp,
              analyst:    bHeader.analyst,
              currency:   bHeader.currency,
              unit:       bHeader.unit,
              thesis:     bHeader.thesis,
              link:       bHeader.link
            }
          });

          // 2. Financials
          await tx.bankFinancials.deleteMany({ where: bankKey });
          if (bankFinRows.length > 0) {
            await tx.bankFinancials.createMany({ data: bankFinRows });
          }

          // 3. KPIs
          await tx.bankKPI.deleteMany({ where: bankKey });
          if (bankKpiRows.length > 0) {
            await tx.bankKPI.createMany({ data: bankKpiRows });
          }
        }, { timeout: 20_000 });

        if (!bankExisted) {
          // Versión anterior: el aviso muestra si cambió la recomendación o el TP.
          const bankPrev = await previousHeader('bank', bankTicker, bankDate);
          notify({
            kind: 'model', modelType: 'bank', ticker: bankTicker, updateDate: bankDate,
            recc: bHeader.recc, tp: bHeader.tp, analyst: bHeader.analyst,
            thesis: bHeader.thesis, link: bHeader.link, previous: bankPrev,
          });
        }

        return NextResponse.json({
          success: true,
          message: `Snapshot de banco ${bankTicker} guardado: ${bankFinRows.length} años + ${bankKpiRows.length} KPIs.`
        });
      }





      // --- NUEVAS TABLAS: COMPANY DEEP DIVE ---
      // Series por período (viernes / fin de mes): upsert que sobrescribe, ver COMPANY_SERIES.
      case 'ValuationHistory':
      case 'ConsensusEstimate':
      case 'PriceVsEarnings':
        return NextResponse.json(await upsertCompanySeries(table, rows));
      case 'ShortInterest':
        await prisma.shortInterest.createMany({ data: withCanonicalTicker(rows), skipDuplicates: true });
        break;
      case 'PriceRange52w': {
        // Desde 2026-12 lo manda un script aparte, varias veces al día. Una fila por
        // (ticker, día) y cada corrida SOBRESCRIBE la del día: con skipDuplicates ganaba la
        // primera corrida y el precio quedaba congelado en el de la mañana. Se conserva la
        // historia diaria (la usan los extracts de consenso y el export).
        // Opcionales con COALESCE: una corrida que no trae market cap o rango no borra el
        // que ya había para ese día.
        const priceRows = dedupeBy(
          (rows as any[])
            .map((r) => ({
              ticker:    r.ticker == null ? '' : normalizeTicker(String(r.ticker)),
              date:      dayKey(r.date),
              pxLast:    numOrNull(r.pxLast    ?? r.px_last),
              high52w:   numOrNull(r.high52w   ?? r.high_52w),
              low52w:    numOrNull(r.low52w    ?? r.low_52w),
              pctRange:  numOrNull(r.pctRange  ?? r.pct_range),
              marketCap: numOrNull(r.marketCap ?? r.market_cap),
            }))
            .filter((r) => r.ticker && r.date && r.pxLast !== null),
          (r) => `${r.ticker}|${r.date}`,
        );
        const priceSkipped = rows.length - priceRows.length;
        if (priceRows.length > 0) {
          await prisma.$executeRaw`
            INSERT INTO price_range_52w (ticker, date, "pxLast", high52w, low52w, "pctRange", market_cap)
            SELECT * FROM unnest(
              ${priceRows.map((r) => r.ticker)}::text[],
              ${priceRows.map((r) => r.date)}::date[],
              ${priceRows.map((r) => r.pxLast)}::float8[],
              ${priceRows.map((r) => r.high52w)}::float8[],
              ${priceRows.map((r) => r.low52w)}::float8[],
              ${priceRows.map((r) => r.pctRange)}::float8[],
              ${priceRows.map((r) => r.marketCap)}::float8[])
            ON CONFLICT (ticker, date) DO UPDATE SET
              "pxLast"   = EXCLUDED."pxLast",
              high52w    = COALESCE(EXCLUDED.high52w,    price_range_52w.high52w),
              low52w     = COALESCE(EXCLUDED.low52w,     price_range_52w.low52w),
              "pctRange" = COALESCE(EXCLUDED."pctRange", price_range_52w."pctRange"),
              market_cap = COALESCE(EXCLUDED.market_cap, price_range_52w.market_cap)`;
        }
        const priceDates = [...new Set(priceRows.map((r) => r.date))].sort();
        return NextResponse.json({
          success: true,
          message: `PriceRange52w: ${priceRows.length} filas upsert (${priceDates.join(', ') || '—'})` +
            (priceSkipped ? `, ${priceSkipped} descartadas (sin ticker, fecha o pxLast) o repetidas.` : '.'),
          written: priceRows.length,
          skipped: priceSkipped,
        });
      }
      case 'AnalystRecommendation':
        await prisma.analystRecommendation.createMany({ data: withCanonicalTicker(rows), skipDuplicates: true });
        break;

      // Liquidez (monto diario transado promedio 5d/3m/6m, en USD). Foto por ticker.
      // replace=true → borra la tabla e inserta la foto en UNA transacción: si algo falla
      // queda la foto anterior, nunca vacía ni a medias. Sin replace → upsert por ticker.
      case 'LiquiditySnapshot': {
        if (rows.length === 0) {
          return NextResponse.json({ error: 'LiquiditySnapshot: payload sin filas. No se borró nada.' }, { status: 400 });
        }
        const parsed = (rows as any[]).map((r) => {
          const day = dayKey(r.date);
          return {
            ticker:                r.ticker == null ? '' : normalizeTicker(String(r.ticker)),
            date:                  day ? new Date(`${day}T00:00:00.000Z`) : null,
            currency:              r.currency ? String(r.currency).trim().toUpperCase() : 'USD',
            avgDailyValueTraded5d: numOrNull(r.avgDailyValueTraded5d),
            avgDailyValueTraded3m: numOrNull(r.avgDailyValueTraded3m),
            avgDailyValueTraded6m: numOrNull(r.avgDailyValueTraded6m),
          };
        });
        // Una fila sin ticker o fecha rechaza el envío entero: con replace, descartarla
        // en silencio dejaría a esa empresa fuera de la foto.
        const bad = parsed.filter((r) => !r.ticker || !r.date).length;
        if (bad > 0) {
          return NextResponse.json(
            { error: `LiquiditySnapshot: ${bad} fila(s) sin ticker o fecha válida. No se escribió nada.` },
            { status: 400 },
          );
        }
        // Ticker repetido: gana la última fila (createMany chocaría con el índice único).
        const liq = dedupeBy(parsed as (typeof parsed[number] & { date: Date })[], (r) => r.ticker);
        const updatedAt = new Date();

        if (toBool(data.replace)) {
          await prisma.$transaction([
            prisma.liquiditySnapshot.deleteMany({}),
            prisma.liquiditySnapshot.createMany({ data: liq.map((r) => ({ ...r, updatedAt })) }),
          ]);
        } else {
          await prisma.$transaction(
            liq.map(({ ticker, ...rest }) =>
              prisma.liquiditySnapshot.upsert({
                where:  { ticker },
                create: { ticker, ...rest },
                update: rest,
              }),
            ),
          );
        }
        return NextResponse.json({
          success: true,
          inserted: liq.length,
          message: `LiquiditySnapshot: ${liq.length} filas ${toBool(data.replace) ? 'escritas (tabla reemplazada)' : 'upsert'}` +
            (liq.length < rows.length ? `, ${rows.length - liq.length} tickers repetidos.` : '.'),
        });
      }

      // Mismo criterio que BankModel: snapshot completo → reemplazo total.
      case 'AnalystModel': {
        const { header, financials, kpis } = data;

        if (!header || !financials) {
          return NextResponse.json(
            { error: 'Payload inválido: Faltan datos del modelo' },
            { status: 400 }
          );
        }

        // Mismo criterio que BankModel: ticker canónico en MAYÚSCULA.
        const modelTicker = normalizeTicker(header.ticker);
        if (!modelTicker) {
          return NextResponse.json(
            { error: 'Payload inválido: el header del modelo no trae ticker' },
            { status: 400 }
          );
        }
        // FK a la maestra (B6): se valida antes de escribir para devolver un mensaje accionable.
        if ((await missingFromMaster([modelTicker])).length) {
          return NextResponse.json({ error: masterMissingMessage([modelTicker]) }, { status: 400 });
        }

        const modelDate = new Date(header.updateDate);
        const modelKey = { ticker: modelTicker, updateDate: modelDate };
        // Celda C9 de la macro; ausente (macro vieja) → false.
        const hasSeries = toBool(header.hasSeries ?? header.has_series);

        const modelFinRows = normalizeRows(
          financials.map((f: any) => ({ ...modelKey, ...f }))
        );

        // Unicidad por (kpiName + kpiOrder), igual que BankKPI. Antes deduplicaba solo
        // por kpiName y descartaba en silencio las filas que repiten nombre dentro de
        // una sección (el típico "Var %"): así se perdieron 649 KPIs en 12 modelos.
        const modelKpiRows = normalizeRows(
          dedupeBy(
            (Array.isArray(kpis) ? kpis : []).map((k: any) => ({
              ...modelKey,
              year:        k.year,
              sectionName: k.sectionName,
              kpiName:     k.kpiName,
              kpiOrder:    k.kpiOrder,
              value:       k.value,
            })),
            (r) => `${r.year}|${r.sectionName}|${r.kpiName}|${r.kpiOrder}`
          )
        );

        // Mismo criterio que BankModel: correo solo para versiones nuevas.
        const modelExisted = await prisma.modelHeader.findUnique({
          where: { ticker_updateDate: modelKey }, select: { ticker: true },
        });

        await prisma.$transaction(async (tx) => {
          // 1. Header — dentro del tx: financials y KPIs tienen FK contra él.
          await tx.modelHeader.upsert({
            where: { ticker_updateDate: modelKey },
            update: {
              recc:      header.recc,
              tp:        header.tp,
              analyst:   header.analyst,
              currency:  header.currency,
              unit:      header.unit,
              hasSeries,
              thesis:    header.thesis,
              link:      header.link
            },
            create: {
              ...modelKey,
              recc:       header.recc,
              tp:         header.tp,
              analyst:    header.analyst,
              currency:   header.currency,
              unit:       header.unit,
              hasSeries,
              thesis:     header.thesis,
              link:       header.link
            }
          });

          // 2. Financials
          await tx.modelFinancials.deleteMany({ where: modelKey });
          if (modelFinRows.length > 0) {
            await tx.modelFinancials.createMany({ data: modelFinRows });
          }

          // 3. KPIs
          await tx.modelKPI.deleteMany({ where: modelKey });
          if (modelKpiRows.length > 0) {
            await tx.modelKPI.createMany({ data: modelKpiRows });
          }
        }, { timeout: 20_000 });

        if (!modelExisted) {
          const modelPrev = await previousHeader('company', modelTicker, modelDate);
          notify({
            kind: 'model', modelType: 'company', ticker: modelTicker, updateDate: modelDate,
            recc: header.recc, tp: header.tp, analyst: header.analyst,
            thesis: header.thesis, link: header.link, previous: modelPrev,
          });
        }

        return NextResponse.json({
          success: true,
          message: `Snapshot de ${modelTicker} guardado: ${modelFinRows.length} años + ${modelKpiRows.length} KPIs.`
        });
      }
      // 👆 HASTA AQUÍ 👆
      // --- RETORNOS DE STOCK SELECTION (SNAPSHOT: REEMPLAZO TOTAL) ---
      // ⚠️ BORRA antes de insertar (igual que las fotos de market, ver replaceSnapshot):
      // guarda un solo estado vigente, así que cada corrida pisa la anterior. Si algún día se quiere serie, hay que cambiar la @id del modelo a
      // [tickerBBG, asOf] y sacar el deleteMany de acá.
      //
      // Payload:
      //   { table: "TickerReturnSnapshot", units: "pct" | "dec", source: "bloomberg",
      //     rows: [{ ticker, company, as_of, currency, price,
      //              ret_month, ret_ytd, ret_year, ret_3y, ret_5y }, ...] }
      //   units: "dec" (default) → 0.0512 = +5,12% · "pct" → 5.12 = +5,12%.
      //   ret_3y / ret_5y se guardan ANUALIZADOS (CAGR), que es como los muestra la vista.
      case 'TickerReturnSnapshot': {
        const units = String(data.units ?? 'dec').toLowerCase();
        if (units !== 'dec' && units !== 'pct') {
          return NextResponse.json({ error: `units debe ser "dec" o "pct" (recibí "${units}")` }, { status: 400 });
        }
        const scale = units === 'pct' ? 0.01 : 1;

        const numOf = (v: any): number | null => {
          if (v === null || v === undefined || v === '') return null;
          const n = typeof v === 'number' ? v : Number(String(v).replace('%', '').trim());
          return Number.isFinite(n) ? n : null;
        };
        const retOf = (v: any): number | null => { const n = numOf(v); return n === null ? null : n * scale; };

        // El ticker se normaliza acá (no en Python): "CAP CI Equity" → "CAP CI", que es
        // la forma con la que la vista hace el cruce. Así da igual cómo lo mande el script.
        const snapRows = dedupeBy(
          (rows as any[])
            .map((r: any) => {
              const rawDate = r.asOf ?? r.as_of ?? r.date ?? r.fecha;
              const asOf = rawDate ? new Date(rawDate) : null;
              const ccy = r.currency ?? r.moneda ?? null;
              return {
                tickerBBG: normBBG(r.tickerBBG ?? r.ticker_bbg ?? r.ticker ?? r.Ticker),
                company:   r.company ?? r.empresa ?? null,
                asOf,
                currency:  typeof ccy === 'string' ? ccy.trim().toUpperCase() || null : null,
                price:     numOf(r.price ?? r.px_last ?? r.pxLast ?? r.PX_LAST),
                retMonth:  retOf(r.retMonth ?? r.ret_month ?? r.mes),
                retYtd:    retOf(r.retYtd   ?? r.ret_ytd   ?? r.ytd),
                retYear:   retOf(r.retYear  ?? r.ret_year  ?? r.year),
                ret3y:     retOf(r.ret3y    ?? r.ret_3y    ?? r.l3y),
                ret5y:     retOf(r.ret5y    ?? r.ret_5y    ?? r.l5y),
                source:    r.source ?? data.source ?? 'bloomberg',
              };
            })
            // Sin ticker o sin fecha la fila no sirve: no se puede cruzar ni fechar.
            .filter((r) => r.tickerBBG && r.asOf && !isNaN((r.asOf as Date).getTime())),
          (r) => r.tickerBBG as string,
        );

        // Guarda: nunca borrar el snapshot vigente por un payload vacío o ilegible.
        if (snapRows.length === 0) {
          return NextResponse.json(
            { error: 'Ninguna fila válida (falta ticker o fecha). NO se borró el snapshot anterior.' },
            { status: 400 },
          );
        }

        const [{ count: deleted }] = await prisma.$transaction([
          prisma.tickerReturnSnapshot.deleteMany({}),
          prisma.tickerReturnSnapshot.createMany({ data: snapRows as any }),
        ]);

        // Chequeo de unidades: un retorno de ±150% en este universo delata que el payload
        // venía en porcentaje declarado como decimal (o al revés). Se avisa, no se bloquea.
        const allRets = snapRows.flatMap((r) => [r.retMonth, r.retYtd, r.retYear, r.ret3y, r.ret5y])
          .filter((v): v is number => v !== null);
        const maxAbs = allRets.length ? Math.max(...allRets.map(Math.abs)) : 0;
        const warning = maxAbs > 1.5
          ? `Hay retornos de hasta ${(maxAbs * 100).toFixed(0)}%. ¿El payload venía en porcentaje? Reenviá con units:"pct".`
          : null;

        // Cruce: un ticker que no homologa contra empresas_industrias_v2 queda invisible
        // en Stock Selection (salvo los de índices y fondos, que cruzan por lib/ssReturnTickers).
        // Se devuelve la lista para que el script lo muestre.
        const empresas = await prisma.empresasIndustriasV2.findMany({ select: { tickerBloomberg: true } });
        const known = new Set([...empresas.map((e) => normBBG(e.tickerBloomberg)).filter(Boolean), ...AGG_TICKER_LIST]);
        const orphans = snapRows.map((r) => r.tickerBBG as string).filter((t) => !known.has(t));

        return NextResponse.json({
          success: true,
          message: `Snapshot de retornos reemplazado: ${deleted} filas borradas, ${snapRows.length} escritas (units=${units}).`,
          replaced: deleted,
          written: snapRows.length,
          warning,
          orphans, // tickers sin homologación → no se ven en la vista
        });
      }

      default:
        return NextResponse.json({ error: `Tabla ${table} no reconocida` }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: `Inyectados ${rows.length} registros en ${table}` });
  } catch (error) {
    // Ahora usamos tableName, que está definida de forma segura
    console.error(`Error en API [${tableName}]:`, error);
    return NextResponse.json({ error: 'Error interno del servidor', details: String(error) }, { status: 500 });
  }
}