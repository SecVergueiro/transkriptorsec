import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import {
  MAX_CHUNK_BYTES,
  audioStream,
  locateAudio,
  readAudioRange,
  type AudioLocation,
} from "@/lib/storage";

type Context = { params: Promise<{ id: string }> };

/**
 * Serve o audio original. Responde a `Range` porque, sem isso, arrastar a barra
 * do player nao funciona — e o proprio elemento <audio> do Chrome nem carrega os
 * metadados.
 */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;

  const row = await prisma.transcription.findUnique({
    where: { id },
    select: { audioPath: true },
  });

  const local = await locateAudio(row?.audioPath ?? null);
  if (!local) {
    return NextResponse.json({ error: "Audio nao disponivel." }, { status: 404 });
  }

  // No Blob quem serve e o CDN, que ja trata Range nativamente: passar os bytes
  // por esta funcao so gastaria banda e tempo.
  if (local.kind === "redirect") {
    return NextResponse.redirect(local.url, 302);
  }

  const header = request.headers.get("range");
  if (!header) return fullResponse(local);

  const parsed = parseRange(header, local.size);
  if (!parsed) {
    return new NextResponse(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${local.size}` },
    });
  }

  // Responder menos do que o cliente pediu e valido em HTTP: ele pede a
  // continuacao no proximo Range, e nenhum arquivo grande precisa caber
  // inteiro na memoria.
  const start = parsed.start;
  const end = Math.min(parsed.end, start + MAX_CHUNK_BYTES - 1);
  const body = await readAudioRange(local, start, end);

  return new NextResponse(new Uint8Array(body), {
    status: 206,
    headers: {
      "Content-Type": local.contentType,
      "Content-Length": String(body.length),
      "Content-Range": `bytes ${start}-${start + body.length - 1}/${local.size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

function fullResponse(file: Extract<AudioLocation, { kind: "file" }>) {
  return new NextResponse(audioStream(file), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  // "bytes=-500" pede os ultimos 500 bytes.
  let start = rawStart ? Number(rawStart) : size - Number(rawEnd);
  let end = rawStart ? (rawEnd ? Number(rawEnd) : size - 1) : size - 1;

  start = Math.max(0, start);
  end = Math.min(end, size - 1);

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
  return { start, end };
}
