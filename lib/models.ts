import type { Device } from "./types.ts";

export type WhisperModel = {
  id: string;
  label: string;
  size: string;
  description: string;
};

/**
 * Modelos Whisper exportados para ONNX. Sao baixados sob demanda e ficam no
 * cache do navegador, entao o primeiro uso de cada um custa o download.
 */
export const MODELS: WhisperModel[] = [
  {
    id: "onnx-community/whisper-tiny",
    label: "Tiny",
    size: "~45 MB",
    description: "O mais rapido. Bom para testar; erra bastante em audio dificil.",
  },
  {
    id: "onnx-community/whisper-base",
    label: "Base",
    size: "~90 MB",
    description: "Equilibrio entre velocidade e qualidade. Padrao.",
  },
  {
    id: "onnx-community/whisper-small",
    label: "Small",
    size: "~250 MB",
    description: "Bem melhor em portugues, ainda roda em maquina modesta.",
  },
  {
    id: "onnx-community/whisper-large-v3-turbo",
    label: "Large v3 Turbo",
    size: "~800 MB",
    description: "A melhor qualidade. Exige WebGPU e bastante memoria.",
  },
];

export const DEFAULT_MODEL_ID = "onnx-community/whisper-base";

export function findModel(id: string): WhisperModel | undefined {
  return MODELS.find((model) => model.id === id);
}

export function modelLabel(id: string): string {
  return findModel(id)?.label ?? id;
}

/** O Whisper espera o nome do idioma em ingles e minusculo. */
export type LanguageOption = { value: string | null; label: string };

export const LANGUAGES: LanguageOption[] = [
  { value: null, label: "Detectar automaticamente" },
  { value: "portuguese", label: "Portugues" },
  { value: "english", label: "Ingles" },
  { value: "spanish", label: "Espanhol" },
  { value: "french", label: "Frances" },
  { value: "german", label: "Alemao" },
  { value: "italian", label: "Italiano" },
  { value: "japanese", label: "Japones" },
];

export function languageLabel(value: string | null): string {
  if (!value || value === "auto") return "Detectado automaticamente";
  const match = LANGUAGES.find((language) => language.value === value);
  if (match) return match.label;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function deviceLabel(device: Device | string): string {
  return device === "webgpu" ? "WebGPU" : "WASM (CPU)";
}

/**
 * Precisao dos pesos. Em WebGPU vale manter o encoder em fp32 e quantizar o
 * decoder, que e onde esta o custo da geracao; em CPU, tudo em q8 para caber
 * na memoria e nao ficar lento demais.
 */
export function dtypeFor(device: Device) {
  return device === "webgpu"
    ? { encoder_model: "fp32" as const, decoder_model_merged: "q4" as const }
    : { encoder_model: "q8" as const, decoder_model_merged: "q8" as const };
}
