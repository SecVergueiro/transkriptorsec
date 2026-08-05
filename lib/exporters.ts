import { formatTimecode } from "./time.ts";
import type { RawSegment, Segment } from "./types.ts";

/** Duracao minima de um segmento sem tempo final confiavel. */
const MIN_SEGMENT_SECONDS = 0.8;
/** Ritmo medio de fala usado para estimar o fim de um segmento truncado. */
const WORDS_PER_SECOND = 2.5;

export function speakerLabel(speaker: number | null | undefined): string {
  return speaker == null ? "Falante" : `Falante ${speaker + 1}`;
}

/**
 * O Whisper as vezes devolve o tempo final como null (tipicamente no ultimo
 * trecho) e, com chunking, pode devolver trechos levemente fora de ordem.
 * Legenda com tempo invalido quebra qualquer player, entao tudo passa por aqui
 * antes de virar SRT/VTT.
 */
export function normalizeSegments(raw: RawSegment[], duration?: number): Segment[] {
  const limit = Number.isFinite(duration) && (duration as number) > 0
    ? (duration as number)
    : Number.POSITIVE_INFINITY;

  const segments: Segment[] = [];
  let previousStart = 0;

  for (const item of raw) {
    const text = (item.text ?? "").trim();
    if (!text) continue;

    let start = Number.isFinite(item.start) ? (item.start as number) : previousStart;
    start = clamp(start, previousStart, limit);

    let end = Number.isFinite(item.end) ? (item.end as number) : Number.NaN;
    if (!Number.isFinite(end) || end <= start) {
      end = start + estimateSpokenSeconds(text);
    }
    end = Math.min(end, limit);
    // Depois do clamp o fim ainda pode ter colado no inicio (audio no limite).
    if (end <= start) end = start + MIN_SEGMENT_SECONDS;

    segments.push({
      start,
      end,
      text,
      speaker: typeof item.speaker === "number" ? item.speaker : null,
    });
    previousStart = start;
  }

  return segments;
}

/** Legenda SRT. O falante entra como prefixo, que e a convencao do formato. */
export function toSRT(segments: Segment[]): string {
  const blocks = segments.map((segment, index) => {
    const from = formatTimecode(segment.start, ",");
    const to = formatTimecode(segment.end, ",");
    return `${index + 1}\n${from} --> ${to}\n${withSpeakerPrefix(segment)}`;
  });

  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

/** Legenda WebVTT. Aqui o falante usa a tag de voz `<v ...>`, que e o padrao. */
export function toVTT(segments: Segment[]): string {
  const blocks = segments.map((segment, index) => {
    const from = formatTimecode(segment.start, ".");
    const to = formatTimecode(segment.end, ".");
    const body =
      segment.speaker == null
        ? segment.text
        : `<v ${speakerLabel(segment.speaker)}>${segment.text}</v>`;
    return `${index + 1}\n${from} --> ${to}\n${body}`;
  });

  return `WEBVTT\n\n` + blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

/** Texto corrido, agrupando falas seguidas do mesmo falante. */
export function toPlainText(segments: Segment[]): string {
  const paragraphs: string[] = [];
  let currentSpeaker: number | null | undefined;
  let buffer: string[] = [];

  const flush = () => {
    if (!buffer.length) return;
    const body = buffer.join(" ");
    paragraphs.push(
      currentSpeaker == null ? body : `${speakerLabel(currentSpeaker)}: ${body}`,
    );
    buffer = [];
  };

  for (const segment of segments) {
    if (segment.speaker !== currentSpeaker) {
      flush();
      currentSpeaker = segment.speaker;
    }
    buffer.push(segment.text);
  }
  flush();

  return paragraphs.join("\n\n") + (paragraphs.length ? "\n" : "");
}

/** Texto com marcacao de tempo por trecho: `[00:01:23] Falante 1: ...`. */
export function toTimestampedText(segments: Segment[]): string {
  const lines = segments.map(
    (segment) => `[${formatTimecode(segment.start, ",").slice(0, 8)}] ${withSpeakerPrefix(segment)}`,
  );
  return lines.join("\n") + (lines.length ? "\n" : "");
}

export const EXPORT_FORMATS = {
  srt: { label: "SRT", extension: "srt", mimeType: "text/plain", build: toSRT },
  vtt: { label: "VTT", extension: "vtt", mimeType: "text/vtt", build: toVTT },
  txt: { label: "Texto", extension: "txt", mimeType: "text/plain", build: toPlainText },
  timestamped: {
    label: "Texto com tempos",
    extension: "txt",
    mimeType: "text/plain",
    build: toTimestampedText,
  },
} as const;

export type ExportFormat = keyof typeof EXPORT_FORMATS;

function withSpeakerPrefix(segment: Segment): string {
  return segment.speaker == null
    ? segment.text
    : `${speakerLabel(segment.speaker)}: ${segment.text}`;
}

function estimateSpokenSeconds(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_SEGMENT_SECONDS, words / WORDS_PER_SECOND);
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
