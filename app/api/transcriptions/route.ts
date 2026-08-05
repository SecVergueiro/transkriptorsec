import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { toRecord } from "@/lib/records";
import { saveAudio } from "@/lib/storage";
import type { Segment } from "@/lib/types";

export async function GET() {
  const rows = await prisma.transcription.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(rows.map(toRecord));
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Envio invalido." }, { status: 400 });
  }

  let payload: CreatePayload;
  try {
    payload = parseCreatePayload(form.get("payload"));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }

  const created = await prisma.transcription.create({
    data: {
      title: payload.title,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      fileSize: payload.fileSize,
      duration: payload.duration,
      modelId: payload.modelId,
      language: payload.language,
      device: payload.device,
      text: payload.text,
      segments: JSON.stringify(payload.segments),
      speakerCount: payload.speakerCount,
      waveform: payload.waveform.length ? JSON.stringify(payload.waveform) : null,
    },
  });

  // O audio e opcional: sem ele a transcricao continua valida, so nao da para
  // reproduzir o original depois.
  const audio = form.get("audio");
  if (audio instanceof File && audio.size > 0) {
    try {
      // Pode voltar null: arquivo grande demais, ou ambiente sem lugar para
      // guardar. Nesses casos a transcricao fica sem reproducao, e so.
      const audioPath = await saveAudio(created.id, audio);
      if (!audioPath) return NextResponse.json(toRecord(created), { status: 201 });

      const withAudio = await prisma.transcription.update({
        where: { id: created.id },
        data: { audioPath },
      });
      return NextResponse.json(toRecord(withAudio), { status: 201 });
    } catch {
      // Guardar o arquivo falhou, mas a transcricao ja esta salva: devolvemos
      // o registro em vez de perder o trabalho todo.
      return NextResponse.json(toRecord(created), { status: 201 });
    }
  }

  return NextResponse.json(toRecord(created), { status: 201 });
}

type CreatePayload = {
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  modelId: string;
  language: string;
  device: string;
  text: string;
  segments: Segment[];
  speakerCount: number;
  waveform: number[];
};

function parseCreatePayload(value: FormDataEntryValue | null): CreatePayload {
  if (typeof value !== "string") throw new Error("Faltou o campo 'payload'.");

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(value);
  } catch {
    throw new Error("O campo 'payload' nao e um JSON valido.");
  }

  const segments = Array.isArray(data.segments) ? (data.segments as Segment[]) : [];
  const waveform = Array.isArray(data.waveform)
    ? data.waveform
        .filter((peak): peak is number => typeof peak === "number" && Number.isFinite(peak))
        .map((peak) => Math.min(100, Math.max(0, Math.round(peak))))
    : [];

  return {
    title: requireText(data.title, "titulo", 200),
    fileName: requireText(data.fileName, "nome do arquivo", 255),
    mimeType: optionalText(data.mimeType, 100) ?? "application/octet-stream",
    fileSize: requireNumber(data.fileSize, "tamanho do arquivo"),
    duration: requireNumber(data.duration, "duracao"),
    modelId: requireText(data.modelId, "modelo", 120),
    language: optionalText(data.language, 40) ?? "auto",
    device: data.device === "webgpu" ? "webgpu" : "wasm",
    text: typeof data.text === "string" ? data.text : "",
    segments,
    speakerCount: Math.max(0, Math.trunc(Number(data.speakerCount) || 0)),
    waveform,
  };
}

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`O campo '${field}' e obrigatorio.`);
  }
  return value.trim().slice(0, maxLength);
}

function optionalText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim().slice(0, maxLength);
}

function requireNumber(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`O campo '${field}' precisa ser um numero.`);
  }
  return parsed;
}
