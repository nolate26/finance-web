import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { normalizeTicker } from '@/lib/issuer';
import { missingFromMaster, masterMissingMessage } from '@/lib/masterTickers';

// Ingest de la hoja "Send Dcto" (macro SubirDcto): descuento holding. Igual que /api/ficha/ingest,
// sin sesión (la macro no manda cookie; la ruta queda fuera del matcher del middleware).
//
// Body: { ticker, currency,
//         holding:  [{ field, value }],                                  ← filas 9, 10, 12, 13
//         stakes:   [{ name, order, pct, ccy, intlShares | null, isPrivate }],  ← desde la fila 15
//         privates: [{ name, multiple,
//                      fields:      [{ field, value | null }],           ← Target Multiple … ROE LTM
//                      projections: [{ field, year, value | null }] }] } ← EBITDA / Net Income por año
//
// Foto por compañía: se borra todo lo del ticker (dcto_headers en cascada) y se reinserta, en una
// transacción. Lo que la hoja dejó de traer (un stake, un año) no sobrevive.

const MAX_ABS_VALUE = 1e18;

const reqString = (field: string, max: number) =>
  z.string({ required_error: `${field} es obligatorio`, invalid_type_error: `${field} debe ser texto` })
    .trim()
    .min(1, `${field} es obligatorio`)
    .max(max, `${field} supera ${max} caracteres`);

const num = (field: string) =>
  z.number({ required_error: `${field} es obligatorio`, invalid_type_error: `${field} debe ser numérico` })
    .finite(`${field} debe ser numérico`)
    .refine((v) => Math.abs(v) < MAX_ABS_VALUE, `${field} fuera de rango`);

// Campos del bloque privado (la macro los valida en orden contra PRIV_FIELDS; acá se mapean a
// columnas sin importar mayúsculas). "Name" y "Multiple" viajan aparte.
const PRIV_COLUMNS = {
  'target multiple': 'targetMultiple',
  'book value ltm':  'bookValueLtm',
  'ebitda ltm':      'ebitdaLtm',
  'net income ltm':  'netIncomeLtm',
  'dfn ltm':         'dfnLtm',
  'equity':          'equity',
  'roe ltm':         'roeLtm',
} as const;
type PrivColumn = (typeof PRIV_COLUMNS)[keyof typeof PRIV_COLUMNS];

const PROJ_FIELDS = { 'ebitda': 'EBITDA', 'net income': 'Net Income' } as const;

const privateSchema = z.object({
  name:     reqString('privates.name', 255),
  multiple: reqString('privates.multiple', 50),
  fields: z.array(z.object({
    field: reqString('field', 100),
    value: num('value').nullable(),
  })).default([]),
  projections: z.array(z.object({
    field: reqString('field', 100),
    year:  z.number({ invalid_type_error: 'year debe ser numérico' }).int('year debe ser entero').min(1900).max(2100),
    value: num('value').nullable(),
  })).default([]),
});

const bodySchema = z.object({
  ticker:   reqString('ticker', 100).transform(normalizeTicker),
  currency: reqString('currency', 10).transform((s) => s.toUpperCase()),
  holding: z.array(z.object({
    field: reqString('holding.field', 255),
    value: num('holding.value'),
  })).min(1, 'holding viene vacío'),
  stakes: z.array(z.object({
    name:      reqString('stakes.name', 255),
    order:     z.number({ invalid_type_error: 'stakes.order debe ser numérico' }).int(),
    pct:       num('stakes.pct'),
    ccy:       reqString('stakes.ccy', 10).transform((s) => s.toUpperCase()),
    intlShares: num('stakes.intlShares').nullable().default(null), // "# acciones internacional" (columna G)
    isPrivate: z.boolean({ invalid_type_error: 'stakes.isPrivate debe ser true/false' }),
  })).min(1, 'stakes viene vacío'),
  privates: z.array(privateSchema).default([]),
});

function formatIssues(err: z.ZodError): string {
  const path = (p: (string | number)[]) =>
    p.map((s, i) => (typeof s === 'number' ? `[${s}]` : i ? `.${s}` : s)).join('');
  const shown = err.issues.slice(0, 10).map((i) => (i.path.length ? `${path(i.path)}: ${i.message}` : i.message));
  const more = err.issues.length - shown.length;
  return shown.join(' | ') + (more > 0 ? ` | … y ${more} errores más` : '');
}

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const dec = (v: number | null) => (v === null ? null : String(v));

export async function POST(request: Request) {
  try {
    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return bad('Payload inválido: el body no es JSON válido (¿números como ".5" sin el 0 inicial?)');
    }

    const parsed = bodySchema.safeParse(data);
    if (!parsed.success) return bad(`Payload inválido: ${formatIssues(parsed.error)}`);
    const { ticker, currency, holding, stakes, privates } = parsed.data;

    // ── Consistencia (la macro ya lo controla; se repite por si el JSON viene de otro lado) ──
    const dupOf = (xs: string[]) => {
      const seen = new Set<string>();
      return xs.find((x) => (seen.has(x.toLowerCase()) ? true : (seen.add(x.toLowerCase()), false)));
    };
    const dupHolding = dupOf(holding.map((h) => h.field));
    if (dupHolding) return bad(`Campo de holding duplicado: "${dupHolding}".`);
    const dupStake = dupOf(stakes.map((s) => s.name));
    if (dupStake) return bad(`Stake duplicado: "${dupStake}".`);
    const dupPriv = dupOf(privates.map((p) => p.name));
    if (dupPriv) return bad(`Bloque privado duplicado: "${dupPriv}".`);

    const stakeByName = new Map(stakes.map((s) => [s.name, s]));
    for (const p of privates) {
      const s = stakeByName.get(p.name);
      if (!s) return bad(`El privado "${p.name}" no está en stakes (el nombre debe coincidir exacto).`);
      if (!s.isPrivate) return bad(`El privado "${p.name}" llega con isPrivate = false en stakes.`);
    }
    const withBlock = new Set(privates.map((p) => p.name));
    const orphan = stakes.find((s) => s.isPrivate && !withBlock.has(s.name));
    if (orphan) return bad(`El stake "${orphan.name}" está marcado privado pero no trae su bloque.`);

    // Bloques privados → columnas de dcto_stakes + filas de dcto_projections.
    const privCols = new Map<string, { multiple: string } & Partial<Record<PrivColumn, string | null>>>();
    const projections: { ticker: string; stakeName: string; field: string; year: number; value: string | null }[] = [];
    for (const p of privates) {
      const cols: { multiple: string } & Partial<Record<PrivColumn, string | null>> = { multiple: p.multiple };
      for (const f of p.fields) {
        const col = PRIV_COLUMNS[f.field.toLowerCase() as keyof typeof PRIV_COLUMNS];
        if (!col) return bad(`Privado "${p.name}": campo desconocido "${f.field}" (se esperan ${Object.keys(PRIV_COLUMNS).join(', ')}).`);
        if (col in cols) return bad(`Privado "${p.name}": campo "${f.field}" repetido.`);
        cols[col] = dec(f.value);
      }
      privCols.set(p.name, cols);

      const seen = new Set<string>();
      for (const pr of p.projections) {
        const field = PROJ_FIELDS[pr.field.toLowerCase() as keyof typeof PROJ_FIELDS];
        if (!field) return bad(`Privado "${p.name}": proyección desconocida "${pr.field}" (se espera EBITDA o Net Income).`);
        const k = `${field}|${pr.year}`;
        if (seen.has(k)) return bad(`Privado "${p.name}": ${field} ${pr.year} repetido.`);
        seen.add(k);
        projections.push({ ticker, stakeName: p.name, field, year: pr.year, value: dec(pr.value) });
      }
    }

    const missing = await missingFromMaster([ticker]);
    if (missing.length) return bad(masterMissingMessage(missing));

    await prisma.$transaction(async (tx) => {
      await tx.dctoHeader.deleteMany({ where: { ticker } }); // cascada: holding, stakes, proyecciones
      await tx.dctoHeader.create({ data: { ticker, currency } });
      await tx.dctoHoldingField.createMany({
        data: holding.map((h, i) => ({ ticker, field: h.field, fieldOrder: i + 1, value: String(h.value) })),
      });
      await tx.dctoStake.createMany({
        data: stakes.map((s) => ({
          ticker,
          name: s.name,
          stakeOrder: s.order,
          pct: String(s.pct),
          ccy: s.ccy,
          intlShares: dec(s.intlShares),
          isPrivate: s.isPrivate,
          ...(privCols.get(s.name) ?? {}),
        })),
      });
      if (projections.length) await tx.dctoProjection.createMany({ data: projections });
    }, { timeout: 20_000 });

    return NextResponse.json({
      ticker,
      holding: holding.length,
      stakes: stakes.length,
      privates: privates.length,
      projections: projections.length,
    });
  } catch (error) {
    console.error('Error en API [DctoIngest]:', error);
    return NextResponse.json({ error: 'Error interno del servidor', details: String(error) }, { status: 500 });
  }
}
