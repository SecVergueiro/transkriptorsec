import type { Segment, TranscriptionRecord } from "./types.ts";

/** Formato da linha crua do banco (segmentos e forma de onda ainda em JSON). */
type TranscriptionRow = Omit<
  TranscriptionRecord,
  "segments" | "waveform" | "createdAt" | "updatedAt"
> & {
  segments: string;
  waveform: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function toRecord(row: TranscriptionRow): TranscriptionRecord {
  return {
    ...row,
    segments: parseSegments(row.segments),
    waveform: parseWaveform(row.waveform),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Nunca deixa um JSON corrompido derrubar a pagina inteira: sem segmentos, a
 * transcricao ainda tem o texto corrido para mostrar.
 */
export function parseSegments(value: string): Segment[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter(isSegment);
  } catch {
    return [];
  }
}

/** Sem forma de onda valida o player cai num visual neutro, sem quebrar. */
export function parseWaveform(value: string | null): number[] {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((peak): peak is number => typeof peak === "number" && Number.isFinite(peak))
      .map((peak) => Math.min(100, Math.max(0, peak)));
  } catch {
    return [];
  }
}

function isSegment(value: unknown): value is Segment {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.start === "number" &&
    typeof candidate.end === "number" &&
    typeof candidate.text === "string" &&
    (candidate.speaker === null || typeof candidate.speaker === "number")
  );
}
