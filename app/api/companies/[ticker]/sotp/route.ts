import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, getSessionUser } from "@/lib/auth";
import { tickerFromPath } from "@/lib/issuer";
import { deleteFromR2, r2KeyFromUrl } from "@/lib/r2";

export const dynamic = "force-dynamic";

// SOTP / ejercicio rápido del analista adjunto al modelo (deep-dive → botón "SOTP").
//
//   GET    ?kind=company|bank        → { items: SotpItem[] } más nuevo primero
//   POST   { kind, fileUrl, fileKey, mimeType, fileName, note }  (cualquier usuario logueado)
//          El archivo ya se subió a R2 vía /api/upload (folder sotp/...); acá sólo se registra.
//   DELETE ?id=N                      → quien lo subió o un admin; borra también el objeto en R2.

export interface SotpItem {
  id:         number;
  fileUrl:    string;
  mimeType:   string;
  fileName:   string | null;
  note:       string | null;
  uploadedBy: string | null;
  createdAt:  string;
}

const KINDS = new Set(["company", "bank"]);
const MIMES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

const toDto = (r: { id: number; fileUrl: string; mimeType: string; fileName: string | null; note: string | null; uploadedBy: string | null; createdAt: Date }): SotpItem => ({
  id: r.id, fileUrl: r.fileUrl, mimeType: r.mimeType, fileName: r.fileName, note: r.note,
  uploadedBy: r.uploadedBy, createdAt: r.createdAt.toISOString(),
});

export async function GET(request: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const ticker = tickerFromPath((await params).ticker).toUpperCase();
  const kind = request.nextUrl.searchParams.get("kind") ?? "company";
  if (!KINDS.has(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });
  try {
    const rows = await prisma.modelSotp.findMany({
      where: { kind, ticker: { equals: ticker, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ items: rows.map(toDto) });
  } catch (e) {
    console.error("[sotp GET]", e);
    return NextResponse.json({ error: "No se pudo cargar el SOTP" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const deny = await requireAuth();
  if (deny) return deny;
  const user = await getSessionUser();
  const ticker = tickerFromPath((await params).ticker).toUpperCase();

  let body: { kind?: string; fileUrl?: string; fileKey?: string; mimeType?: string; fileName?: string; note?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }
  const kind = body.kind ?? "company";
  if (!KINDS.has(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });
  if (!body.mimeType || !MIMES.has(body.mimeType)) return NextResponse.json({ error: "Tipo de archivo no permitido" }, { status: 415 });
  // Sólo archivos de nuestro bucket (los sube /api/upload).
  const key = r2KeyFromUrl(body.fileUrl);
  if (!key || !key.startsWith("sotp/")) return NextResponse.json({ error: "fileUrl inválida" }, { status: 400 });

  try {
    const saved = await prisma.modelSotp.create({
      data: {
        kind, ticker,
        fileUrl:    body.fileUrl!,
        fileKey:    key,
        mimeType:   body.mimeType,
        fileName:   body.fileName?.slice(0, 300) || null,
        note:       body.note?.trim().slice(0, 500) || null,
        uploadedBy: user?.email ?? null,
      },
    });
    return NextResponse.json({ ok: true, item: toDto(saved) });
  } catch (e) {
    console.error("[sotp POST]", e);
    return NextResponse.json({ error: "No se pudo guardar el SOTP" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const deny = await requireAuth();
  if (deny) return deny;
  const user = await getSessionUser();
  const ticker = tickerFromPath((await params).ticker).toUpperCase();
  const id = Number(request.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "id inválido" }, { status: 400 });

  try {
    const row = await prisma.modelSotp.findUnique({ where: { id } });
    if (!row || row.ticker.toUpperCase() !== ticker) return NextResponse.json({ error: "No encontrado" }, { status: 404 });
    if (user?.role !== "admin" && row.uploadedBy !== user?.email) {
      return NextResponse.json({ error: "Sólo quien lo subió o un admin puede borrarlo" }, { status: 403 });
    }
    await prisma.modelSotp.delete({ where: { id } });
    await deleteFromR2(row.fileKey);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[sotp DELETE]", e);
    return NextResponse.json({ error: "No se pudo borrar" }, { status: 500 });
  }
}
