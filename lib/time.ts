/**
 * Formata segundos como timecode de legenda: HH:MM:SS,mmm (SRT) ou HH:MM:SS.mmm (VTT).
 * Valores invalidos ou negativos viram zero em vez de "NaN:NaN".
 */
export function formatTimecode(seconds: number, msSeparator: "," | "." = ","): string {
  const totalMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));

  const ms = totalMs % 1000;
  const totalSec = (totalMs - ms) / 1000;
  const s = totalSec % 60;
  const totalMin = (totalSec - s) / 60;
  const m = totalMin % 60;
  const h = (totalMin - m) / 60;

  return (
    `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}` + msSeparator + `${pad(ms, 3)}`
  );
}

/** Formato curto para a interface: 4:07 ou 1:04:07. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const s = total % 60;
  const totalMin = (total - s) / 60;
  const m = totalMin % 60;
  const h = (totalMin - m) / 60;

  return h > 0 ? `${h}:${pad(m, 2)}:${pad(s, 2)}` : `${m}:${pad(s, 2)}`;
}

/** Tamanho de arquivo legivel: 4,2 MB. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const decimals = exponent === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals).replace(".", ",")} ${units[exponent]}`;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}
