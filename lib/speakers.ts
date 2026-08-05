/**
 * Cores dos falantes, na ordem em que entram na conversa. Escolhidas para se
 * distinguirem tambem por luminosidade, e nao so por matiz, para quem tem
 * dificuldade de diferenciar cores. O rotulo textual ("Falante 2") aparece
 * sempre junto, entao a cor nunca e a unica informacao.
 */
export const SPEAKER_COLORS = [
  "#5eead4", // turquesa
  "#a5b4fc", // indigo claro
  "#fcd34d", // ambar
  "#f9a8d4", // rosa
  "#86efac", // verde
  "#fdba74", // laranja
] as const;

export function speakerColor(speaker: number | null | undefined): string {
  if (speaker == null) return "#6b7482";
  return SPEAKER_COLORS[speaker % SPEAKER_COLORS.length];
}
