/** O Whisper e o pyannote esperam audio mono a 16 kHz. */
export const TARGET_SAMPLE_RATE = 16000;

export const ACCEPTED_AUDIO_TYPES = "audio/*,video/mp4,video/webm,video/quicktime";

/** Quantas barras a forma de onda guarda. Suficiente para uma tela larga. */
export const WAVEFORM_BUCKETS = 180;

export type DecodedAudio = {
  audio: Float32Array;
  duration: number;
  /** Picos de amplitude de 0 a 100, um por barra da forma de onda. */
  peaks: number[];
};

/**
 * Decodifica o arquivo para PCM mono a 16 kHz. Roda na thread principal porque
 * a Web Audio API nao existe dentro de um Worker; o resultado e um buffer
 * transferivel, entao a copia para o worker sai de graca.
 */
export async function decodeAudioFile(file: File): Promise<DecodedAudio> {
  const bytes = await file.arrayBuffer();
  const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });

  try {
    const decoded = await context.decodeAudioData(bytes);
    const audio = downmixToMono(decoded);
    // Os picos saem daqui porque e o unico momento em que temos o PCM: o buffer
    // e transferido para o worker logo depois e fica inacessivel.
    return { audio, duration: decoded.duration, peaks: extractPeaks(audio) };
  } catch (error) {
    throw new Error(
      `Nao consegui decodificar "${file.name}". O navegador pode nao suportar esse formato de audio.`,
      { cause: error },
    );
  } finally {
    void context.close();
  }
}

/**
 * Sempre devolve um Float32Array novo: o array do AudioBuffer pertence ao
 * contexto de audio e nao pode ser transferido para o worker.
 */
function downmixToMono(buffer: AudioBuffer): Float32Array {
  const length = buffer.length;
  const mono = new Float32Array(length);

  if (buffer.numberOfChannels === 1) {
    mono.set(buffer.getChannelData(0));
    return mono;
  }

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) mono[i] += data[i];
  }
  for (let i = 0; i < length; i++) mono[i] /= buffer.numberOfChannels;

  return mono;
}

/**
 * Reduz o PCM a um pico por barra para desenhar a forma de onda.
 *
 * Usa o maior valor absoluto de cada intervalo, e nao a media: a media achata
 * a fala num traco quase reto, enquanto o pico preserva a silhueta que faz a
 * forma de onda ser reconhecivel. A escala e normalizada pelo maior pico do
 * arquivo, para que audio gravado baixo nao apareca como uma linha plana.
 */
export function extractPeaks(audio: Float32Array, buckets = WAVEFORM_BUCKETS): number[] {
  if (!audio.length || buckets <= 0) return [];

  const size = audio.length / buckets;
  const peaks: number[] = [];
  let loudest = 0;

  for (let bucket = 0; bucket < buckets; bucket++) {
    const start = Math.floor(bucket * size);
    const end = Math.min(audio.length, Math.floor((bucket + 1) * size));

    let peak = 0;
    for (let i = start; i < end; i++) {
      const value = Math.abs(audio[i]);
      if (value > peak) peak = value;
    }

    peaks.push(peak);
    if (peak > loudest) loudest = peak;
  }

  if (loudest === 0) return peaks.map(() => 0);
  return peaks.map((peak) => Math.round((peak / loudest) * 100));
}

/** Nome de arquivo sem extensao, para sugerir um titulo. */
export function titleFromFileName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^./\\]+$/, "");
  return withoutExtension.replace(/[_-]+/g, " ").trim() || fileName;
}
