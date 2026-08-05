/**
 * Mede o acerto da diarizacao contra um gabarito conhecido.
 *
 *   npm run eval:audio              # uma vez, para gerar os audios
 *   npm run eval:diar               # roda a avaliacao
 *   npm run eval:diar -- --varrer   # testa outras janelas e sobreposicoes
 *
 * Usa as funcoes reais de lib/diarization.ts, nao uma reimplementacao — se o
 * algoritmo mudar, o numero aqui muda junto.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  AutoModelForAudioFrameClassification,
  AutoProcessor,
} from "@huggingface/transformers";

import { stitchSpeakerWindows } from "../lib/diarization.ts";
import { RATE, lerWavMono16k } from "./wav.mjs";

const DIR = path.join(process.cwd(), "eval", "fixtures");
/** Resolucao da avaliacao, em segundos. */
const PASSO = 0.01;

/** Mesmos valores usados pelo worker. */
const JANELA_PADRAO = 10;
const SOBREPOSICAO_PADRAO = 2;

/** Mesmo mapeamento do worker: 0 e silencio, 4-6 sao fala sobreposta. */
const CLASSE_PARA_FALANTE = { 0: null, 1: 0, 2: 1, 3: 2, 4: 0, 5: 0, 6: 1 };

const CASOS = ["dialogo-jfk-ted", "dialogo-mlk-ted"];
const VARRER = process.argv.includes("--varrer");

const CONFIGS = [
  [10, 2],
  [10, 4],
  [10, 6],
  [10, 8],
  [15, 5],
  [20, 5],
  [30, 10],
];

const modelId = "onnx-community/pyannote-segmentation-3.0";
const processor = await AutoProcessor.from_pretrained(modelId);
const model = await AutoModelForAudioFrameClassification.from_pretrained(modelId);

for (const caso of CASOS) {
  const wav = path.join(DIR, `${caso}.wav`);
  const json = path.join(DIR, `${caso}.json`);

  if (!existsSync(wav) || !existsSync(json)) {
    console.error(`faltando ${caso}. Rode primeiro: npm run eval:audio`);
    process.exit(1);
  }

  const audio = lerWavMono16k(wav);
  const gabarito = JSON.parse(readFileSync(json, "utf8"));
  const reais = new Set(gabarito.map((t) => t.quem)).size;

  console.log(`\n${caso}  —  ${(audio.length / RATE).toFixed(1)}s, ${reais} pessoas, ${gabarito.length} turnos`);
  console.log("  janela  sobrep.  detectados  acerto");
  console.log("  -------------------------------------");

  const configs = VARRER ? CONFIGS : [[JANELA_PADRAO, SOBREPOSICAO_PADRAO]];

  for (const [janela, sobreposicao] of configs) {
    const falantes = await diarizar(audio, janela, sobreposicao);
    const detectados = new Set(falantes.map((s) => s.id)).size;
    const marca = janela === JANELA_PADRAO && sobreposicao === SOBREPOSICAO_PADRAO ? " <- em uso" : "";

    console.log(
      `  ${String(janela).padStart(4)}s  ${String(sobreposicao).padStart(5)}s  ` +
        `${String(detectados).padStart(8)}    ${(acerto(falantes, gabarito) * 100).toFixed(1)}%${marca}`,
    );
  }
}

console.log(`\nAcaso, com duas pessoas: 50%. Abaixo disso significa que o modelo`);
console.log(`fragmentou os falantes em identidades demais.`);

/** Percorre o audio em janelas sobrepostas, como o worker faz. */
async function diarizar(audio, janelaSeg, sobreposicaoSeg) {
  const janelaAmostras = janelaSeg * RATE;
  const passoAmostras = (janelaSeg - sobreposicaoSeg) * RATE;
  const janelas = [];

  for (let offset = 0; offset < audio.length; offset += passoAmostras) {
    const pedaco = audio.subarray(offset, Math.min(offset + janelaAmostras, audio.length));
    if (pedaco.length < RATE / 2) break;

    const inputs = await processor(pedaco);
    const { logits } = await model(inputs);
    const [cru] = processor.post_process_speaker_diarization(logits, pedaco.length);

    janelas.push({
      offset: offset / RATE,
      segments: cru
        .map((s) => ({ ...s, id: CLASSE_PARA_FALANTE[s.id] }))
        .filter((s) => s.id != null),
    });

    if (offset + janelaAmostras >= audio.length) break;
  }

  return stitchSpeakerWindows(janelas, sobreposicaoSeg);
}

/**
 * Fracao do tempo de fala atribuida a pessoa certa.
 *
 * O casamento entre falantes previstos e reais e UM-PARA-UM, como no DER:
 * deixar dois previstos apontarem para a mesma pessoa inflaria o resultado,
 * justamente escondendo o erro de partir um falante em varios. Previsto que
 * sobra conta como tempo errado.
 */
function acerto(falantes, gabarito) {
  const duracao = Math.max(...gabarito.map((t) => t.end));
  const ids = [...new Set(falantes.map((s) => s.id))];
  const reais = [...new Set(gabarito.map((t) => t.quem))];

  const quemFalaEm = (t) => gabarito.find((x) => t >= x.start && t < x.end)?.quem ?? null;

  let melhor = 0;
  for (const mapa of atribuicoesUmParaUm(ids, reais)) {
    let certos = 0;
    let total = 0;

    for (let t = 0; t < duracao; t += PASSO) {
      const real = quemFalaEm(t);
      if (!real) continue; // pausas nao contam
      total++;

      const previsto = falantes.find((x) => t >= x.start && t < x.end);
      if (previsto && mapa.get(previsto.id) === real) certos++;
    }

    melhor = Math.max(melhor, total ? certos / total : 0);
  }
  return melhor;
}

/** Toda forma de casar previstos com reais sem repetir ninguem. */
function atribuicoesUmParaUm(ids, reais) {
  const resultado = [];

  const passo = (indice, restantes, atual) => {
    if (indice === reais.length) {
      resultado.push(new Map(atual));
      return;
    }
    // Este falante real pode ficar sem correspondente.
    passo(indice + 1, restantes, atual);

    for (const id of restantes) {
      atual.set(id, reais[indice]);
      passo(indice + 1, restantes.filter((x) => x !== id), atual);
      atual.delete(id);
    }
  };

  passo(0, ids, new Map());
  return resultado;
}
