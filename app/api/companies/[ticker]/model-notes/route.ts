import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, getSessionUser } from "@/lib/auth";
import { tickerFromPath } from "@/lib/issuer";
import { periodLabel } from "@/lib/quarters";

export const dynamic = "force-dynamic";

// Contexto de las actualizaciones de un modelo (deep-dive → ModelExplorer / BankModelExplorer).
//
//   GET ?kind=company|bank → { notes: { "2026-11-30": {...} }, fichas: [...] }
//       notes  = comentario libre por versión (model_update_notes)
//       fichas = Fichas PDF (Presentations → Fichas) de la compañía, individuales y multi,
//                para que el front diga "post 3Q26" cruzando la fecha del modelo con la de
//                subida de la ficha.
//   PUT { kind, updateDate, note } → guarda el comentario (vacío = lo borra). Cualquier
//       usuario logueado, como los comentarios de Last Ficha.

export interface ModelUpdateNoteDto { note: string; updatedBy: string | null; updatedAt: string }
export interface ModelFichaRef { quarterLabel: string; uploadedAt: string; title: string; multi: boolean }
export interface ModelNotesPayload {
  notes: Record<string, ModelUpdateNoteDto>;   // clave: updateDate "YYYY-MM-DD"
  fichas: ModelFichaRef[];                     // más nueva primero
}

const KINDS = new Set(["company", "bank"]);
const parseDate = (s: unknown): Date | null => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return isNaN(d.getTime()) ? null : d;
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const ticker = tickerFromPath((await params).ticker);
  const kind = request.nextUrl.searchParams.get("kind") ?? "company";
  if (!KINDS.has(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });
  try {
    const up = ticker.toUpperCase();
    const [notes, fichas] = await Promise.all([
      prisma.modelUpdateNote.findMany({ where: { kind, ticker: { equals: ticker, mode: "insensitive" } } }).catch(() => []),
      prisma.ficha.findMany({
        where: { OR: [{ ticker: up }, { tickers: { some: { ticker: up } } }] },
        select: { fiscalYear: true, quarter: true, month: true, title: true, createdAt: true, ticker: true },
        orderBy: { createdAt: "desc" },
      }).catch(() => []),
    ]);
    const payload: ModelNotesPayload = {
      notes: Object.fromEntries(notes.map((n) => [
        n.updateDate.toISOString().slice(0, 10),
        { note: n.note, updatedBy: n.updatedBy, updatedAt: n.updatedAt.toISOString() },
      ])),
      fichas: fichas.map((f) => ({
        quarterLabel: periodLabel(f.fiscalYear, f.quarter, f.month),
        uploadedAt: f.createdAt.toISOString(),
        title: f.title,
        multi: f.ticker == null,
      })),
    };
    return NextResponse.json(payload);
  } catch (e) {
    console.error("[model-notes GET]", e);
    return NextResponse.json({ error: "No se pudo cargar el contexto del modelo" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const deny = await requireAuth();
  if (deny) return deny;
  const user = await getSessionUser();
  const ticker = tickerFromPath((await params).ticker);

  let body: { kind?: string; updateDate?: string; note?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }
  const kind = body.kind ?? "company";
  if (!KINDS.has(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });
  const updateDate = parseDate(body.updateDate);
  if (!updateDate) return NextResponse.json({ error: "updateDate inválida (YYYY-MM-DD)" }, { status: 400 });
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

  try {
    const where = { kind_ticker_updateDate: { kind, ticker, updateDate } };
    if (!note) {
      await prisma.modelUpdateNote.deleteMany({ where: { kind, ticker, updateDate } });
      return NextResponse.json({ ok: true, note: null });
    }
    const saved = await prisma.modelUpdateNote.upsert({
      where,
      create: { kind, ticker, updateDate, note, updatedBy: user?.email ?? null },
      update: { note, updatedBy: user?.email ?? null },
    });
    const dto: ModelUpdateNoteDto = { note: saved.note, updatedBy: saved.updatedBy, updatedAt: saved.updatedAt.toISOString() };
    return NextResponse.json({ ok: true, note: dto });
  } catch (e) {
    console.error("[model-notes PUT]", e);
    return NextResponse.json({ error: "No se pudo guardar el comentario" }, { status: 500 });
  }
}
