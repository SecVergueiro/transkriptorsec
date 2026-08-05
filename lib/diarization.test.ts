import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assignSpeakers,
  mergeAdjacentSpeakers,
  stitchSpeakerWindows,
  type SpeakerSegment,
} from "./diarization.ts";
import type { Segment } from "./types.ts";

const speech = (id: number, start: number, end: number): SpeakerSegment => ({
  id,
  start,
  end,
  confidence: 0.9,
});

test("mergeAdjacentSpeakers junta falas coladas do mesmo falante", () => {
  const merged = mergeAdjacentSpeakers([speech(0, 0, 2), speech(0, 2.1, 4), speech(1, 4.5, 6)]);
  assert.equal(merged.length, 2);
  assert.deepEqual([merged[0].start, merged[0].end], [0, 4]);
  assert.equal(merged[1].id, 1);
});

test("mergeAdjacentSpeakers preserva a troca de falante", () => {
  const merged = mergeAdjacentSpeakers([speech(0, 0, 2), speech(1, 2, 4), speech(0, 4, 6)]);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((s) => s.id), [0, 1, 0]);
});

test("stitch mantem uma identidade so quando a mesma pessoa cruza a janela", () => {
  // Duas janelas de 10s com 2s de sobreposicao. Na segunda janela o modelo
  // numerou a mesma pessoa como "1" em vez de "0".
  const stitched = stitchSpeakerWindows(
    [
      { offset: 0, segments: [speech(0, 0, 10)] },
      { offset: 8, segments: [speech(1, 0, 10)] },
    ],
    2,
  );

  assert.equal(new Set(stitched.map((s) => s.id)).size, 1, "deveria ser uma pessoa so");
  assert.equal(stitched[0].start, 0);
  assert.equal(stitched[stitched.length - 1].end, 18);
});

test("stitch cria um novo falante para quem so aparece depois", () => {
  const stitched = stitchSpeakerWindows(
    [
      { offset: 0, segments: [speech(0, 0, 10)] },
      { offset: 8, segments: [speech(0, 0, 4), speech(1, 5, 10)] },
    ],
    2,
  );

  assert.equal(new Set(stitched.map((s) => s.id)).size, 2);
});

test("stitch nao deixa dois falantes locais tomarem o mesmo id global", () => {
  const stitched = stitchSpeakerWindows(
    [
      { offset: 0, segments: [speech(0, 0, 6), speech(1, 6, 10)] },
      // Ambos falam na sobreposicao; cada um so pode casar com um global.
      { offset: 8, segments: [speech(0, 0, 2), speech(1, 0.5, 2.5)] },
    ],
    2,
  );

  // Em 9,5s as duas pessoas da segunda janela estao falando: precisam ser
  // dois falantes distintos, nao o mesmo id repetido.
  const simultaneous = stitched.filter((s) => s.start <= 9.5 && s.end >= 9.5);
  assert.equal(simultaneous.length, 2);
  assert.notEqual(simultaneous[0].id, simultaneous[1].id);
});

test("stitch nao duplica o trecho sobreposto", () => {
  const stitched = stitchSpeakerWindows(
    [
      { offset: 0, segments: [speech(0, 0, 10)] },
      { offset: 8, segments: [speech(0, 0, 10)] },
    ],
    2,
  );

  const total = stitched.reduce((sum, s) => sum + (s.end - s.start), 0);
  assert.ok(total <= 18.01, `tempo total inflado: ${total}`);
});

test("assignSpeakers da a cada trecho o falante dominante", () => {
  const segments: Segment[] = [
    { start: 0, end: 3, text: "primeira fala", speaker: null },
    { start: 3, end: 6, text: "resposta", speaker: null },
  ];
  const { segments: result, speakerCount } = assignSpeakers(segments, [
    speech(7, 0, 2.9),
    speech(4, 3.1, 6),
  ]);

  assert.equal(speakerCount, 2);
  // Ids renumerados por ordem de aparicao, entao 7 -> 0 e 4 -> 1.
  assert.equal(result[0].speaker, 0);
  assert.equal(result[1].speaker, 1);
});

test("assignSpeakers escolhe quem fala mais dentro do trecho", () => {
  const segments: Segment[] = [
    // Aqui o falante 1 domina: 8s contra 2s do falante 0.
    { start: 0, end: 10, text: "trecho longo", speaker: null },
    { start: 10, end: 12, text: "trecho curto", speaker: null },
  ];
  const { segments: result, speakerCount } = assignSpeakers(segments, [
    speech(0, 0, 2),
    speech(1, 2, 10),
    speech(0, 10, 12),
  ]);

  assert.equal(speakerCount, 2);
  // Renumeracao por ordem de aparicao: o dominante do primeiro trecho vira 0.
  assert.equal(result[0].speaker, 0);
  assert.equal(result[1].speaker, 1);
});

test("assignSpeakers repassa o falante anterior para trechos sem sobreposicao", () => {
  const segments: Segment[] = [
    { start: 0, end: 2, text: "com falante", speaker: null },
    { start: 50, end: 52, text: "fora da diarizacao", speaker: null },
  ];
  const { segments: result } = assignSpeakers(segments, [speech(0, 0, 2)]);
  assert.equal(result[1].speaker, 0);
});

test("assignSpeakers sem diarizacao devolve tudo sem falante", () => {
  const segments: Segment[] = [{ start: 0, end: 2, text: "sozinho", speaker: 3 }];
  const { segments: result, speakerCount } = assignSpeakers(segments, []);
  assert.equal(speakerCount, 0);
  assert.equal(result[0].speaker, null);
});
