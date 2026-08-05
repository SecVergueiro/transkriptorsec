import assert from "node:assert/strict";
import { test } from "node:test";

import {
  normalizeSegments,
  toPlainText,
  toSRT,
  toTimestampedText,
  toVTT,
} from "./exporters.ts";
import { formatClock, formatFileSize, formatTimecode } from "./time.ts";
import type { Segment } from "./types.ts";

const dialogue: Segment[] = [
  { start: 0, end: 2.5, text: "Bom dia, tudo bem?", speaker: 0 },
  { start: 2.5, end: 5.25, text: "Tudo otimo, e voce?", speaker: 1 },
  { start: 5.25, end: 7, text: "Tambem.", speaker: 0 },
];

test("formatTimecode monta HH:MM:SS com milissegundos", () => {
  assert.equal(formatTimecode(0), "00:00:00,000");
  assert.equal(formatTimecode(1.5), "00:00:01,500");
  assert.equal(formatTimecode(61.25), "00:01:01,250");
  assert.equal(formatTimecode(3725.007), "01:02:05,007");
  assert.equal(formatTimecode(1.5, "."), "00:00:01.500");
});

test("formatTimecode nao produz NaN nem tempo negativo", () => {
  assert.equal(formatTimecode(Number.NaN), "00:00:00,000");
  assert.equal(formatTimecode(-5), "00:00:00,000");
  assert.equal(formatTimecode(Number.POSITIVE_INFINITY), "00:00:00,000");
});

test("formatTimecode arredonda sem estourar o campo de milissegundos", () => {
  // 0,9999s arredonda para 1000ms: precisa virar 1s, nao "00:00:00,1000".
  assert.equal(formatTimecode(0.9999), "00:00:01,000");
  assert.equal(formatTimecode(59.9999), "00:01:00,000");
});

test("formatClock omite a hora quando nao existe", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(247), "4:07");
  assert.equal(formatClock(3847), "1:04:07");
});

test("formatFileSize escolhe a unidade", () => {
  assert.equal(formatFileSize(0), "0 KB");
  assert.equal(formatFileSize(900), "900 B");
  assert.equal(formatFileSize(4_404_019), "4,2 MB");
});

test("normalizeSegments descarta trechos vazios", () => {
  const result = normalizeSegments([
    { start: 0, end: 1, text: "ola" },
    { start: 1, end: 2, text: "   " },
    { start: 2, end: 3, text: null },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].text, "ola");
});

test("normalizeSegments inventa um fim quando o Whisper devolve null", () => {
  const [segment] = normalizeSegments([{ start: 10, end: null, text: "uma frase com cinco palavras" }]);
  assert.ok(segment.end > segment.start, "o fim precisa vir depois do inicio");
  assert.ok(segment.end <= 12, `estimativa exagerada: ${segment.end}`);
});

test("normalizeSegments respeita a duracao do audio", () => {
  const [segment] = normalizeSegments([{ start: 9.5, end: null, text: "final cortado" }], 10);
  assert.equal(segment.end, 10);
  assert.ok(segment.start < segment.end);
});

test("normalizeSegments forca inicios em ordem crescente", () => {
  const result = normalizeSegments([
    { start: 5, end: 6, text: "segundo" },
    { start: 1, end: 2, text: "fora de ordem" },
  ]);
  assert.ok(result[1].start >= result[0].start);
});

test("normalizeSegments nunca gera duracao zero ou negativa", () => {
  const result = normalizeSegments([
    { start: 4, end: 4, text: "colado" },
    { start: 8, end: 2, text: "invertido" },
  ]);
  for (const segment of result) {
    assert.ok(segment.end > segment.start, `${segment.start} -> ${segment.end}`);
  }
});

test("toSRT numera a partir de 1 e usa virgula nos milissegundos", () => {
  const srt = toSRT(dialogue);
  const lines = srt.split("\n");
  assert.equal(lines[0], "1");
  assert.equal(lines[1], "00:00:00,000 --> 00:00:02,500");
  assert.equal(lines[2], "Falante 1: Bom dia, tudo bem?");
  assert.equal(lines[3], "");
  assert.equal(lines[4], "2");
  assert.ok(srt.endsWith("\n"));
});

test("toSRT omite o prefixo quando nao ha falantes", () => {
  const srt = toSRT([{ start: 0, end: 1, text: "sozinho", speaker: null }]);
  assert.ok(srt.includes("\nsozinho"));
  assert.ok(!srt.includes("Falante"));
});

test("toVTT comeca com o cabecalho e usa ponto nos milissegundos", () => {
  const vtt = toVTT(dialogue);
  assert.ok(vtt.startsWith("WEBVTT\n\n"));
  assert.ok(vtt.includes("00:00:00.000 --> 00:00:02.500"));
  assert.ok(vtt.includes("<v Falante 1>Bom dia, tudo bem?</v>"));
});

test("exportadores lidam com lista vazia", () => {
  assert.equal(toSRT([]), "");
  assert.equal(toVTT([]), "WEBVTT\n\n");
  assert.equal(toPlainText([]), "");
  assert.equal(toTimestampedText([]), "");
});

test("toPlainText agrupa falas seguidas do mesmo falante", () => {
  const text = toPlainText([
    { start: 0, end: 1, text: "Primeira.", speaker: 0 },
    { start: 1, end: 2, text: "Ainda eu.", speaker: 0 },
    { start: 2, end: 3, text: "Agora eu.", speaker: 1 },
  ]);
  assert.equal(text, "Falante 1: Primeira. Ainda eu.\n\nFalante 2: Agora eu.\n");
});

test("toTimestampedText marca o inicio de cada trecho", () => {
  const text = toTimestampedText(dialogue);
  assert.equal(text.split("\n")[0], "[00:00:00] Falante 1: Bom dia, tudo bem?");
  assert.equal(text.split("\n")[1], "[00:00:02] Falante 2: Tudo otimo, e voce?");
});
