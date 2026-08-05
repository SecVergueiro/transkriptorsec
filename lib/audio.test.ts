import assert from "node:assert/strict";
import { test } from "node:test";

import { extractPeaks, titleFromFileName } from "./audio.ts";

test("extractPeaks devolve uma barra por intervalo pedido", () => {
  const audio = new Float32Array(1000).fill(0.5);
  assert.equal(extractPeaks(audio, 20).length, 20);
  assert.equal(extractPeaks(audio, 7).length, 7);
});

test("extractPeaks normaliza pelo pico mais alto do arquivo", () => {
  // Silencio, meio volume, volume cheio: o maior sempre chega a 100.
  const audio = new Float32Array([0, 0, 0.25, 0.25, 0.5, 0.5]);
  assert.deepEqual(extractPeaks(audio, 3), [0, 50, 100]);
});

test("extractPeaks usa o pico, nao a media", () => {
  // Um estalo curto no meio de um trecho silencioso precisa aparecer.
  const audio = new Float32Array(100);
  audio[50] = 1;
  const [peak] = extractPeaks(audio, 1);
  assert.equal(peak, 100);
});

test("extractPeaks trata audio negativo pelo valor absoluto", () => {
  const audio = new Float32Array([-0.8, -0.8, 0.4, 0.4]);
  assert.deepEqual(extractPeaks(audio, 2), [100, 50]);
});

test("extractPeaks nao divide por zero em audio totalmente silencioso", () => {
  const peaks = extractPeaks(new Float32Array(100), 5);
  assert.equal(peaks.length, 5);
  assert.ok(peaks.every((peak) => peak === 0));
});

test("extractPeaks lida com audio vazio", () => {
  assert.deepEqual(extractPeaks(new Float32Array(0), 10), []);
});

test("extractPeaks cobre o audio inteiro, sem sobrar cauda", () => {
  // 10 amostras em 3 intervalos: o ultimo pico tem que enxergar o fim.
  const audio = new Float32Array(10);
  audio[9] = 1;
  const peaks = extractPeaks(audio, 3);
  assert.equal(peaks[2], 100, "o ultimo intervalo precisa alcancar a ultima amostra");
});

test("extractPeaks aceita menos amostras que intervalos", () => {
  const peaks = extractPeaks(new Float32Array([1, 0.5]), 8);
  assert.equal(peaks.length, 8);
  assert.ok(peaks.every((peak) => peak >= 0 && peak <= 100));
});

test("titleFromFileName remove a extensao e separadores", () => {
  assert.equal(titleFromFileName("reuniao-diretoria.mp3"), "reuniao diretoria");
  assert.equal(titleFromFileName("entrevista_joao_2026.wav"), "entrevista joao 2026");
  assert.equal(titleFromFileName("sem-extensao"), "sem extensao");
});

test("titleFromFileName nao devolve vazio", () => {
  assert.equal(titleFromFileName(".mp3"), ".mp3");
});
