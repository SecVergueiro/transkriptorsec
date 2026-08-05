/** Um trecho falado, com tempo em segundos a partir do inicio do audio. */
export type Segment = {
  start: number;
  end: number;
  text: string;
  /** Indice do falante (0, 1, 2...) ou null quando a diarizacao esta desligada. */
  speaker: number | null;
};

/** Segmento ainda cru, do jeito que sai do Whisper: tempos podem vir nulos. */
export type RawSegment = {
  start?: number | null;
  end?: number | null;
  text?: string | null;
  speaker?: number | null;
};

export type Device = "webgpu" | "wasm";

export type TranscriptionResult = {
  text: string;
  segments: Segment[];
  speakerCount: number;
  language: string;
  duration: number;
  modelId: string;
  device: Device;
};

/** Registro do banco, ja com os segmentos desserializados. */
export type TranscriptionRecord = {
  id: string;
  title: string;
  notes: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  modelId: string;
  language: string;
  device: string;
  text: string;
  segments: Segment[];
  speakerCount: number;
  audioPath: string | null;
  /** Picos de 0 a 100 para a forma de onda; vazio quando nao foram gravados. */
  waveform: number[];
  createdAt: string;
  updatedAt: string;
};

// --- Mensagens trocadas com o Web Worker ---

export type WorkerRequest =
  | { type: "load"; modelId: string; diarize: boolean }
  | {
      type: "transcribe";
      jobId: string;
      audio: Float32Array;
      duration: number;
      modelId: string;
      language: string | null;
      diarize: boolean;
    };

export type WorkerResponse =
  | { type: "device"; device: Device }
  /** Download de um arquivo do modelo em andamento. */
  | {
      type: "download";
      file: string;
      progress: number;
      loaded: number;
      total: number;
    }
  | { type: "ready"; modelId: string }
  | { type: "status"; jobId: string; stage: TranscribeStage }
  /** Avanco dentro do estagio atual, de 0 a 1. */
  | { type: "progress"; jobId: string; ratio: number }
  /** Texto parcial durante a geracao, para dar feedback ao vivo. */
  | { type: "partial"; jobId: string; text: string; time: number }
  | { type: "done"; jobId: string; result: TranscriptionResult }
  | { type: "error"; jobId: string | null; message: string };

export type TranscribeStage =
  | "carregando-modelo"
  | "transcrevendo"
  | "identificando-falantes"
  | "finalizando";
