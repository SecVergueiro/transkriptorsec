import type { Segment } from "./types.ts";

/** Trecho de fala atribuido a um falante, em segundos. */
export type SpeakerSegment = {
  id: number;
  start: number;
  end: number;
  confidence: number;
};

export type SpeakerWindow = {
  /** Deslocamento da janela no audio completo, em segundos. */
  offset: number;
  segments: SpeakerSegment[];
};

/** Falas separadas por menos que isso viram uma so. */
const MERGE_GAP_SECONDS = 0.25;
/** Falas mais curtas que isso sao ruido de segmentacao. */
const MIN_SPEECH_SECONDS = 0.2;

/**
 * O pyannote-segmentation e treinado em janelas de 10s e numera os falantes
 * localmente: o "0" de uma janela nao e necessariamente o "0" da seguinte.
 * Para o audio inteiro, processamos em janelas sobrepostas e costuramos as
 * identidades comparando quem fala na regiao de sobreposicao.
 */
export function stitchSpeakerWindows(
  windows: SpeakerWindow[],
  overlapSeconds: number,
): SpeakerSegment[] {
  const global: SpeakerSegment[] = [];
  let nextGlobalId = 0;
  let previousEnd = 0;

  windows.forEach((window, index) => {
    const local = window.segments
      .map((segment) => ({
        ...segment,
        start: segment.start + window.offset,
        end: segment.end + window.offset,
      }))
      .filter((segment) => segment.end - segment.start >= MIN_SPEECH_SECONDS);

    if (!local.length) return;

    // Na primeira janela nao ha o que costurar: os ids locais viram globais.
    if (index === 0) {
      const mapping = new Map<number, number>();
      for (const segment of local) {
        if (!mapping.has(segment.id)) mapping.set(segment.id, nextGlobalId++);
        global.push({ ...segment, id: mapping.get(segment.id)! });
      }
      previousEnd = Math.max(...local.map((s) => s.end));
      return;
    }

    // Metade da sobreposicao e a fronteira: antes dela vale o que ja foi
    // decidido, depois dela vale esta janela. Evita contar o mesmo trecho duas
    // vezes e ainda deixa material suficiente para comparar identidades.
    const boundary = window.offset + overlapSeconds / 2;
    const mapping = matchSpeakers(local, global, window.offset, previousEnd, nextGlobalId);
    nextGlobalId = mapping.nextGlobalId;

    for (const segment of local) {
      const start = Math.max(segment.start, boundary);
      if (segment.end - start < MIN_SPEECH_SECONDS) continue;
      global.push({ ...segment, start, id: mapping.byLocalId.get(segment.id)! });
    }

    previousEnd = Math.max(previousEnd, ...local.map((s) => s.end));
  });

  return mergeAdjacentSpeakers(global);
}

/**
 * Casa os falantes locais desta janela com os globais ja conhecidos, pelo tempo
 * que compartilham na regiao de sobreposicao. Guloso: o par com maior
 * sobreposicao decide primeiro, e cada falante global so pode ser reivindicado
 * uma vez por janela.
 */
function matchSpeakers(
  local: SpeakerSegment[],
  global: SpeakerSegment[],
  regionStart: number,
  regionEnd: number,
  nextGlobalId: number,
) {
  const localIds = [...new Set(local.map((s) => s.id))];
  const globalIds = [...new Set(global.map((s) => s.id))];

  const candidates: { localId: number; globalId: number; overlap: number }[] = [];
  for (const localId of localIds) {
    const localSpans = local.filter((s) => s.id === localId);
    for (const globalId of globalIds) {
      const globalSpans = global.filter((s) => s.id === globalId);
      const overlap = sharedTime(localSpans, globalSpans, regionStart, regionEnd);
      if (overlap > 0) candidates.push({ localId, globalId, overlap });
    }
  }
  candidates.sort((a, b) => b.overlap - a.overlap);

  const byLocalId = new Map<number, number>();
  const claimed = new Set<number>();
  for (const candidate of candidates) {
    if (byLocalId.has(candidate.localId) || claimed.has(candidate.globalId)) continue;
    byLocalId.set(candidate.localId, candidate.globalId);
    claimed.add(candidate.globalId);
  }

  // Quem nao casou com ninguem entrou agora na conversa.
  for (const localId of localIds) {
    if (!byLocalId.has(localId)) byLocalId.set(localId, nextGlobalId++);
  }

  return { byLocalId, nextGlobalId };
}

function sharedTime(
  a: SpeakerSegment[],
  b: SpeakerSegment[],
  regionStart: number,
  regionEnd: number,
): number {
  let total = 0;
  for (const left of a) {
    for (const right of b) {
      const start = Math.max(left.start, right.start, regionStart);
      const end = Math.min(left.end, right.end, regionEnd);
      if (end > start) total += end - start;
    }
  }
  return total;
}

/** Junta falas coladas do mesmo falante e ordena a linha do tempo. */
export function mergeAdjacentSpeakers(segments: SpeakerSegment[]): SpeakerSegment[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const merged: SpeakerSegment[] = [];

  for (const segment of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && previous.id === segment.id && segment.start - previous.end <= MERGE_GAP_SECONDS) {
      previous.end = Math.max(previous.end, segment.end);
      previous.confidence = Math.max(previous.confidence, segment.confidence);
      continue;
    }
    merged.push({ ...segment });
  }

  return merged;
}

/**
 * Cola os falantes nos trechos transcritos. Cada trecho do Whisper recebe o
 * falante com quem divide mais tempo, e os ids sao renumerados na ordem em que
 * aparecem para que "Falante 1" seja sempre quem fala primeiro.
 */
export function assignSpeakers(
  segments: Segment[],
  speakers: SpeakerSegment[],
): { segments: Segment[]; speakerCount: number } {
  if (!speakers.length) {
    return { segments: segments.map((s) => ({ ...s, speaker: null })), speakerCount: 0 };
  }

  const renumbered = new Map<number, number>();
  const withSpeakers: Segment[] = segments.map((segment): Segment => {
    const dominant = dominantSpeaker(segment, speakers);
    if (dominant == null) return { ...segment, speaker: null };

    if (!renumbered.has(dominant)) renumbered.set(dominant, renumbered.size);
    return { ...segment, speaker: renumbered.get(dominant)! };
  });

  // Trechos sem falante herdam o anterior: silencio no meio de uma fala longa
  // nao deveria virar um "sem falante" no meio do texto.
  let last: number | null = null;
  for (const segment of withSpeakers) {
    if (segment.speaker == null) segment.speaker = last;
    else last = segment.speaker;
  }

  return { segments: withSpeakers, speakerCount: renumbered.size };
}

function dominantSpeaker(segment: Segment, speakers: SpeakerSegment[]): number | null {
  const totals = new Map<number, number>();

  for (const speaker of speakers) {
    const start = Math.max(segment.start, speaker.start);
    const end = Math.min(segment.end, speaker.end);
    if (end <= start) continue;
    totals.set(speaker.id, (totals.get(speaker.id) ?? 0) + (end - start));
  }

  let best: number | null = null;
  let bestTime = 0;
  for (const [id, time] of totals) {
    if (time > bestTime) {
      best = id;
      bestTime = time;
    }
  }
  return best;
}
