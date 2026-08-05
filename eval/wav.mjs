/** Leitura e escrita de WAV PCM 16 bits, sem dependencias. */
import { readFileSync } from "node:fs";

export const RATE = 16000;

/** Le um WAV de qualquer taxa/canais e devolve mono a 16 kHz. */
export function lerWavMono16k(caminho) {
  const b = readFileSync(caminho);
  const canais = b.readUInt16LE(22);
  const taxa = b.readUInt32LE(24);

  let offset = 12;
  while (offset < b.length) {
    const id = b.toString("ascii", offset, offset + 4);
    const tamanho = b.readUInt32LE(offset + 4);

    if (id === "data") {
      const quadros = Math.floor(tamanho / 2 / canais);
      const mono = new Float32Array(quadros);
      for (let f = 0; f < quadros; f++) {
        let soma = 0;
        for (let c = 0; c < canais; c++) {
          soma += b.readInt16LE(offset + 8 + (f * canais + c) * 2) / 32768;
        }
        mono[f] = soma / canais;
      }
      return reamostrar(mono, taxa, RATE);
    }
    offset += 8 + tamanho;
  }
  throw new Error(`chunk 'data' nao encontrado em ${caminho}`);
}

export function reamostrar(entrada, de, para) {
  if (de === para) return entrada;

  const razao = de / para;
  const saida = new Float32Array(Math.floor(entrada.length / razao));
  for (let i = 0; i < saida.length; i++) {
    const posicao = i * razao;
    const indice = Math.floor(posicao);
    const fracao = posicao - indice;
    const proximo = Math.min(indice + 1, entrada.length - 1);
    saida[i] = entrada[indice] * (1 - fracao) + entrada[proximo] * fracao;
  }
  return saida;
}

/** Iguala a intensidade: o volume nao pode denunciar quem esta falando. */
export function normalizarRms(trecho, alvo = 0.08) {
  let soma = 0;
  for (const v of trecho) soma += v * v;

  const rms = Math.sqrt(soma / trecho.length);
  if (rms === 0) return trecho;

  const ganho = alvo / rms;
  const saida = new Float32Array(trecho.length);
  for (let i = 0; i < trecho.length; i++) {
    saida[i] = Math.max(-1, Math.min(1, trecho[i] * ganho));
  }
  return saida;
}

export function escreverWav(audio) {
  const b = Buffer.alloc(44 + audio.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + audio.length * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(audio.length * 2, 40);

  for (let i = 0; i < audio.length; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, audio[i])) * 32767), 44 + i * 2);
  }
  return b;
}
