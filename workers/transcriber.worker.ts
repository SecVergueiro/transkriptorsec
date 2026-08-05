/// <reference lib="webworker" />

import {
  AutoModelForAudioFrameClassification,
  AutoProcessor,
  WhisperTextStreamer,
  pipeline,
} from "@huggingface/transformers";

import {
  assignSpeakers,
  stitchSpeakerWindows,
  type SpeakerSegment,
  type SpeakerWindow,
} from "@/lib/diarization";
import { normalizeSegments } from "@/lib/exporters";
import { dtypeFor } from "@/lib/models";
import type { Device, RawSegment, WorkerRequest, WorkerResponse } from "@/lib/types";

const SAMPLE_RATE = 16000;
const DIARIZATION_MODEL_ID = "onnx-community/pyannote-segmentation-3.0";

/** O Whisper so enxerga 30s por vez; o passo menor evita cortar palavras. */
const ASR_CHUNK_SECONDS = 30;
const ASR_STRIDE_SECONDS = 5;

/** O pyannote foi treinado em janelas de 10s: sair disso piora o resultado. */
const DIARIZATION_WINDOW_SECONDS = 10;
const DIARIZATION_OVERLAP_SECONDS = 2;

/**
 * O modelo devolve 7 classes por quadro, e nem toda classe e um falante:
 * 0 e silencio e 4-6 sao dois falantes ao mesmo tempo. Para a fala sobreposta
 * ficamos com o primeiro do par, porque manter a continuidade da conversa vale
 * mais do que acertar quem falou por cima de quem.
 */
const CLASS_TO_SPEAKER: Record<number, number | null> = {
  0: null, // silencio
  1: 0,
  2: 1,
  3: 2,
  4: 0, // falantes 1 e 2
  5: 0, // falantes 1 e 3
  6: 1, // falantes 2 e 3
};

type AsrCache = { modelId: string; device: Device; instance: AnyPipeline };
type DiarizerCache = { processor: AnyProcessor; model: AnyModel };

// Os tipos publicos do transformers.js sao unioes muito abertas para o que
// usamos aqui, entao mantemos aliases locais em vez de espalhar `any`.
type AnyPipeline = Awaited<ReturnType<typeof pipeline>> & {
  tokenizer: ConstructorParameters<typeof WhisperTextStreamer>[0];
  processor?: { feature_extractor?: { config?: Record<string, number> } };
  model?: { config?: Record<string, number> };
};
type AnyProcessor = Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> & {
  feature_extractor: { config: { sampling_rate: number } };
  post_process_speaker_diarization: (
    logits: unknown,
    numSamples: number,
  ) => SpeakerSegment[][];
};
type AnyModel = Awaited<ReturnType<typeof AutoModelForAudioFrameClassification.from_pretrained>>;

let asrCache: AsrCache | null = null;
let diarizerCache: DiarizerCache | null = null;
let resolvedDevice: Device | null = null;

function post(message: WorkerResponse) {
  self.postMessage(message);
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;

  if (request.type === "load") {
    void warmUp(request.modelId, request.diarize);
    return;
  }

  if (request.type === "transcribe") {
    void runTranscription(request);
  }
});

// Detecta o hardware assim que o worker sobe, para a interface poder dizer se
// vai rodar em WebGPU antes mesmo do primeiro arquivo.
void detectDevice();

/** WebGPU quando existir; senao WASM na CPU. */
async function detectDevice(): Promise<Device> {
  if (resolvedDevice) return resolvedDevice;

  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu) {
    try {
      if (await gpu.requestAdapter()) {
        resolvedDevice = "webgpu";
        post({ type: "device", device: "webgpu" });
        return "webgpu";
      }
    } catch {
      // Sem adaptador utilizavel: seguimos para o WASM.
    }
  }

  resolvedDevice = "wasm";
  post({ type: "device", device: "wasm" });
  return "wasm";
}

async function warmUp(modelId: string, diarize: boolean) {
  try {
    const device = await detectDevice();
    await getAsr(modelId, device);
    if (diarize) await getDiarizer();
    post({ type: "ready", modelId });
  } catch (error) {
    post({ type: "error", jobId: null, message: describeError(error) });
  }
}

async function getAsr(modelId: string, device: Device): Promise<AnyPipeline> {
  if (asrCache && asrCache.modelId === modelId && asrCache.device === device) {
    return asrCache.instance;
  }

  const instance = (await pipeline("automatic-speech-recognition", modelId, {
    device,
    dtype: dtypeFor(device),
    progress_callback: reportDownload,
  })) as AnyPipeline;

  asrCache = { modelId, device, instance };
  return instance;
}

async function getDiarizer(): Promise<DiarizerCache> {
  if (diarizerCache) return diarizerCache;

  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(DIARIZATION_MODEL_ID, {
      progress_callback: reportDownload,
    }) as Promise<AnyProcessor>,
    AutoModelForAudioFrameClassification.from_pretrained(DIARIZATION_MODEL_ID, {
      progress_callback: reportDownload,
    }),
  ]);

  diarizerCache = { processor, model };
  return diarizerCache;
}

function reportDownload(event: unknown) {
  const item = event as {
    status?: string;
    file?: string;
    progress?: number;
    loaded?: number;
    total?: number;
  };
  if (item?.status !== "progress" || !item.file) return;

  post({
    type: "download",
    file: item.file,
    progress: item.progress ?? 0,
    loaded: item.loaded ?? 0,
    total: item.total ?? 0,
  });
}

async function runTranscription(request: Extract<WorkerRequest, { type: "transcribe" }>) {
  const { jobId, audio, duration, modelId, language, diarize } = request;

  try {
    post({ type: "status", jobId, stage: "carregando-modelo" });
    const device = await detectDevice();
    const transcriber = await getAsr(modelId, device);
    if (diarize) await getDiarizer();

    post({ type: "status", jobId, stage: "transcrevendo" });
    const { text, chunks } = await transcribe(transcriber, audio, language, jobId, duration);

    let segments = normalizeSegments(
      chunks.length ? chunks : [{ start: 0, end: duration, text }],
      duration,
    );
    let speakerCount = 0;

    if (diarize) {
      post({ type: "status", jobId, stage: "identificando-falantes" });
      const speakers = await diarizeAudio(audio, jobId);
      const assigned = assignSpeakers(segments, speakers);
      segments = assigned.segments;
      speakerCount = assigned.speakerCount;
    }

    post({ type: "status", jobId, stage: "finalizando" });
    post({
      type: "done",
      jobId,
      result: {
        text: text.trim(),
        segments,
        speakerCount,
        language: language ?? "auto",
        duration,
        modelId,
        device,
      },
    });
  } catch (error) {
    post({ type: "error", jobId, message: describeError(error) });
  }
}

async function transcribe(
  transcriber: AnyPipeline,
  audio: Float32Array,
  language: string | null,
  jobId: string,
  duration: number,
): Promise<{ text: string; chunks: RawSegment[] }> {
  // O streamer nos entrega o texto token a token, junto com o tempo do trecho
  // que esta sendo decodificado. E o que permite mostrar a transcricao
  // aparecendo ao vivo em vez de uma barra parada.
  let streamed = "";
  let chunkTime = 0;

  const streamer = new WhisperTextStreamer(transcriber.tokenizer, {
    time_precision: timePrecision(transcriber),
    on_chunk_start: (time: number) => {
      chunkTime = time;
      // O inicio do trecho em decodificacao e a melhor medida real de avanco
      // que o Whisper oferece.
      if (duration > 0) {
        post({ type: "progress", jobId, ratio: Math.min(1, time / duration) });
      }
    },
    callback_function: (piece: string) => {
      streamed += piece;
      post({ type: "partial", jobId, text: streamed, time: chunkTime });
    },
  });

  const output = (await (transcriber as unknown as CallableAsr)(audio, {
    return_timestamps: true,
    chunk_length_s: ASR_CHUNK_SECONDS,
    stride_length_s: ASR_STRIDE_SECONDS,
    task: "transcribe",
    ...(language ? { language } : {}),
    streamer,
  })) as { text: string; chunks?: { timestamp: [number, number | null]; text: string }[] };

  return {
    text: output.text ?? "",
    chunks: (output.chunks ?? []).map((chunk) => ({
      start: chunk.timestamp?.[0] ?? null,
      end: chunk.timestamp?.[1] ?? null,
      text: chunk.text,
    })),
  };
}

type CallableAsr = (audio: Float32Array, options: Record<string, unknown>) => Promise<unknown>;

/**
 * Quantos segundos vale um quadro do decoder. O streamer usa isso para
 * converter os tokens de tempo do Whisper em segundos.
 */
function timePrecision(transcriber: AnyPipeline): number {
  const chunkLength = transcriber.processor?.feature_extractor?.config?.chunk_length;
  const maxPositions = transcriber.model?.config?.max_source_positions;
  if (chunkLength && maxPositions) return chunkLength / maxPositions;
  return 0.02; // valor padrao do Whisper
}

/**
 * Percorre o audio em janelas de 10s com sobreposicao, roda a segmentacao em
 * cada uma e costura as identidades no final.
 */
async function diarizeAudio(audio: Float32Array, jobId: string): Promise<SpeakerSegment[]> {
  const { processor, model } = await getDiarizer();

  const windowSamples = DIARIZATION_WINDOW_SECONDS * SAMPLE_RATE;
  const hopSamples = (DIARIZATION_WINDOW_SECONDS - DIARIZATION_OVERLAP_SECONDS) * SAMPLE_RATE;
  const minimumSamples = SAMPLE_RATE / 2; // meio segundo

  const windows: SpeakerWindow[] = [];

  for (let offset = 0; offset < audio.length; offset += hopSamples) {
    const slice = audio.subarray(offset, Math.min(offset + windowSamples, audio.length));
    if (slice.length < minimumSamples) break;

    const inputs = await processor(slice);
    const { logits } = (await model(inputs)) as { logits: unknown };
    const [raw] = processor.post_process_speaker_diarization(logits, slice.length);

    windows.push({
      offset: offset / SAMPLE_RATE,
      segments: toSpeakerSegments(raw),
    });

    post({ type: "progress", jobId, ratio: Math.min(1, (offset + windowSamples) / audio.length) });

    if (offset + windowSamples >= audio.length) break;
  }

  return stitchSpeakerWindows(windows, DIARIZATION_OVERLAP_SECONDS);
}

/** Traduz as classes cruas do modelo em falantes, descartando o silencio. */
function toSpeakerSegments(raw: SpeakerSegment[]): SpeakerSegment[] {
  const segments: SpeakerSegment[] = [];

  for (const item of raw) {
    const speaker = CLASS_TO_SPEAKER[item.id];
    if (speaker == null) continue;
    segments.push({ ...item, id: speaker });
  }

  return segments;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
