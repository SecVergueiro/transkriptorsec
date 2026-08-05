import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { toRecord } from "@/lib/records";
import { deleteAudio } from "@/lib/storage";
import type { Segment } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const row = await prisma.transcription.findUnique({ where: { id } });

  if (!row) return notFound();
  return NextResponse.json(toRecord(row));
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo invalido." }, { status: 400 });
  }

  const data: Record<string, unknown> = {};

  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return NextResponse.json({ error: "O titulo nao pode ficar vazio." }, { status: 400 });
    data.title = title.slice(0, 200);
  }

  if ("notes" in body) {
    data.notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;
  }

  if ("text" in body) {
    data.text = typeof body.text === "string" ? body.text : "";
  }

  if ("segments" in body) {
    if (!Array.isArray(body.segments)) {
      return NextResponse.json({ error: "'segments' precisa ser uma lista." }, { status: 400 });
    }
    data.segments = JSON.stringify(body.segments as Segment[]);
  }

  if (!Object.keys(data).length) {
    return NextResponse.json({ error: "Nada para atualizar." }, { status: 400 });
  }

  try {
    const updated = await prisma.transcription.update({ where: { id }, data });
    return NextResponse.json(toRecord(updated));
  } catch {
    return notFound();
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;

  const row = await prisma.transcription.findUnique({ where: { id } });
  if (!row) return notFound();

  await deleteAudio(row.audioPath);
  await prisma.transcription.delete({ where: { id } });

  return new NextResponse(null, { status: 204 });
}

function notFound() {
  return NextResponse.json({ error: "Transcricao nao encontrada." }, { status: 404 });
}
