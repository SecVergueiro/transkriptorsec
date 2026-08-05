import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import {
  MAX_CHUNK_BYTES,
  audioStream,
  readAudioRange,
  statAudio,
  type AudioFile,
} from "@/lib/storage";

type Context = { params: Promise<{ id: string }> };

/**
 * Serve o audio original. Responde a `Range` porque, sem isso, arrastar a barra
 * do player nao funciona — e o proprio elemento <audio> do Chrome nem carrega os
 * metadados.
 *
 * Cada resposta devolve no maximo MAX_CHUNK_BYTES. Responder menos do que o
 * cliente pediu e valido em HTTP: ele simplesmente pede a continuacao no proximo
 * `Range`, e assim nenhum arquivo grande precisa ser carregado inteiro.
 */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;

  const row = await prisma.transcription.findUnique({
    where: { id },
    select: { audioPath: true },
  });

  const file = await statAudio(row?.audioPath ?? null);
  if (!file) {
    return NextResponse.json({ error: "Audio nao disponivel." }, { status: 404 });
  }

  const header = request.headers.get("range");
  if (!header) return fullResponse(file);

  const parsed = parseRange(header, file.size);
  if (!parsed) {
    return new NextResponse(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${file.size}` },
    });
  }

  const start = parsed.start;
  const end = Math.min(parsed.end, start + MAX_CHUNK_BYTES - 1);
  const body = await readAudioRange(file, start, end);

  return new NextResponse(new Uint8Array(body), {
    status: 206,
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(body.length),
      "Content-Range": `bytes ${start}-${start + body.length - 1}/${file.size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

/**
 * Sem `Range` o cliente espera o arquivo inteiro, entao aqui vale streaming:
 * um audio longo nao pode virar centenas de MB de memoria de uma vez.
 */
function fullResponse(file: AudioFile) {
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
