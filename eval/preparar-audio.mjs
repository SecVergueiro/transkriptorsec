/**
 * Monta os audios de teste da diarizacao a partir de gravacoes publicas.
 *
 * Os audios nao ficam no repositorio: este script baixa as fontes e gera os
 * dialogos em eval/fixtures/. Assim o teste e reprodutivel sem redistribuir
 * gravacoes de terceiros.
 *
 *   npm run eval:audio
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { RATE, escreverWav, lerWavMono16k, normalizarRms } from "./wav.mjs";

const DIR = path.join(process.cwd(), "eval", "fixtures");

/** Tres vozes humanas distintas, do dataset de exemplos do transformers.js. */
const FONTES = {
  "jfk.wav": "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav",
  "mlk.wav": "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/mlk.wav",
  "ted_60.wav": "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/ted_60.wav",
};

/**
 * Cada dialogo alterna turnos de duas pessoas diferentes. Nao e uma conversa
 * espontanea — veja as ressalvas em docs/ARQUITETURA.md — mas as vozes sao
 * reais e o gabarito e exato, o que permite medir em vez de opinar.
 */
const DIALOGOS = {
  "dialogo-jfk-ted": {
    pausa: 0.18,
    turnos: [
      { quem: "A", fonte: "jfk.wav", de: 0, ate: 4 },
      { quem: "B", fonte: "ted_60.wav", de: 6, ate: 11 },
      { quem: "A", fonte: "jfk.wav", de: 4, ate: 7.5 },
      { quem: "B", fonte: "ted_60.wav", de: 22, ate: 26.5 },
      { quem: "A", fonte: "jfk.wav", de: 7.5, ate: 10.5 },
      { quem: "B", fonte: "ted_60.wav", de: 38, ate: 43 },
    ],
  },
  "dialogo-mlk-ted": {
    pausa: 0.15,
    turnos: [
      { quem: "A", fonte: "ted_60.wav", de: 0, ate: 3 },
      { quem: "B", fonte: "mlk.wav", de: 0, ate: 2.5 },
      { quem: "A", fonte: "ted_60.wav", de: 12, ate: 18 },
      { quem: "B", fonte: "mlk.wav", de: 2.5, ate: 5 },
      { quem: "A", fonte: "ted_60.wav", de: 30, ate: 33 },
      { quem: "B", fonte: "mlk.wav", de: 5, ate: 9 },
      { quem: "A", fonte: "ted_60.wav", de: 45, ate: 51 },
      { quem: "B", fonte: "mlk.wav", de: 9, ate: 12 },
    ],
  },
};

mkdirSync(DIR, { recursive: true });

for (const [nome, url] of Object.entries(FONTES)) {
  const destino = path.join(DIR, nome);
  if (existsSync(destino)) {
    console.log(`ja existe  ${nome}`);
    continue;
  }

  process.stdout.write(`baixando  ${nome} ... `);
  const resposta = await fetch(url);
  if (!resposta.ok) throw new Error(`falha ao baixar ${nome}: ${resposta.status}`);
  writeFileSync(destino, Buffer.from(await resposta.arrayBuffer()));
  console.log("ok");
}

const cache = new Map();
const carregar = (nome) => {
  if (!cache.has(nome)) cache.set(nome, lerWavMono16k(path.join(DIR, nome)));
  return cache.get(nome);
};

for (const [nome, config] of Object.entries(DIALOGOS)) {
  const pedacos = [];
  const gabarito = [];
  let cursor = 0;

  for (const turno of config.turnos) {
    const fonte = carregar(turno.fonte);
    const trecho = normalizarRms(
      fonte.subarray(Math.floor(turno.de * RATE), Math.floor(turno.ate * RATE)),
    );

    gabarito.push({
      quem: turno.quem,
      start: Number(cursor.toFixed(3)),
      end: Number((cursor + trecho.length / RATE).toFixed(3)),
    });

    pedacos.push(trecho, new Float32Array(Math.floor(config.pausa * RATE)));
    cursor += trecho.length / RATE + config.pausa;
  }

  const total = pedacos.reduce((n, c) => n + c.length, 0);
  const audio = new Float32Array(total);
  let pos = 0;
  for (const c of pedacos) {
    audio.set(c, pos);
    pos += c.length;
  }

  writeFileSync(path.join(DIR, `${nome}.wav`), escreverWav(audio));
  writeFileSync(path.join(DIR, `${nome}.json`), JSON.stringify(gabarito, null, 2));
  console.log(
    `gerado    ${nome}.wav  (${(audio.length / RATE).toFixed(1)}s, ${gabarito.length} turnos)`,
  );
}
