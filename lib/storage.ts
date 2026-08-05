import { mkdir, open, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/** Os audios ficam fora de `public/` para nao virarem URL adivinhavel. */
const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");

const EXTENSION_BY_MIME: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export async function saveAudio(id: string, file: File): Promise<string> {
  await mkdir(UPLOADS_DIR, { recursive: true });

  const fileName = `${id}.${extensionFor(file)}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(UPLOADS_DIR, fileName), bytes);

  return fileName;
}

export async function deleteAudio(fileName: string | null): Promise<void> {
  const target = resolveAudioPath(fileName);
  if (!target) return;

  try {
    await unlink(target);
  } catch (error) {
    // Arquivo ja removido na mao: apagar o registro ainda deve funcionar.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export type AudioFile = {
  path: string;
  size: number;
  contentType: string;
};

export async function statAudio(fileName: string | null): Promise<AudioFile | null> {
  const target = resolveAudioPath(fileName);
  if (!target) return null;

  try {
    const info = await stat(target);
    return { path: target, size: info.size, contentType: contentTypeFor(target) };
  } catch {
    return null;
  }
}

/**
 * Maior pedaco devolvido numa unica resposta. O cliente de midia pede o resto
 * em novas requisicoes com `Range`, entao um audio de uma hora nunca precisa
 * caber inteiro na memoria.
 */
export const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

/** Quanto se le por vez ao servir o arquivo inteiro. */
const STREAM_CHUNK_BYTES = 256 * 1024;

/**
 * Serve o arquivo completo sem carrega-lo todo na memoria. O stream e
 * pull-based: cada pedaco so e lido quando o consumidor pede o anterior.
 */
export function audioStream(file: AudioFile): ReadableStream<Uint8Array> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  let position = 0;

  return new ReadableStream<Uint8Array>({
    async start() {
      handle = await open(file.path, "r");
    },
    async pull(controller) {
      if (!handle) return controller.close();

      const buffer = Buffer.alloc(Math.min(STREAM_CHUNK_BYTES, file.size - position));
      if (!buffer.length) {
        await handle.close();
        handle = null;
        return controller.close();
      }

      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) {
        await handle.close();
        handle = null;
        return controller.close();
      }

      position += bytesRead;
      controller.enqueue(new Uint8Array(buffer.subarray(0, bytesRead)));
    },
    async cancel() {
      // O usuario fechou a pagina no meio do download.
      await handle?.close();
      handle = null;
    },
  });
}

/** Le um intervalo fechado [start, end] do arquivo. */
export async function readAudioRange(
  file: AudioFile,
  start: number,
  end: number,
): Promise<Buffer> {
  const length = end - start + 1;
  const buffer = Buffer.alloc(length);

  const handle = await open(file.path, "r");
  try {
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Resolve o nome guardado no banco para um caminho absoluto, recusando
 * qualquer coisa que tente escapar da pasta de uploads.
 */
function resolveAudioPath(fileName: string | null): string | null {
  if (!fileName) return null;

  const resolved = path.resolve(UPLOADS_DIR, fileName);
  const root = path.resolve(UPLOADS_DIR);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;

  return resolved;
}

function extensionFor(file: File): string {
  const fromMime = EXTENSION_BY_MIME[file.type];
  if (fromMime) return fromMime;

  const fromName = path.extname(file.name).replace(".", "").toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(fromName) ? fromName : "bin";
}

function contentTypeFor(filePath: string): string {
  const extension = path.extname(filePath).replace(".", "").toLowerCase();
  const match = Object.entries(EXTENSION_BY_MIME).find(([, value]) => value === extension);
  return match?.[0] ?? "application/octet-stream";
}
