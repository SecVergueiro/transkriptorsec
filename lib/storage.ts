import { mkdir, open, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/** Os audios locais ficam fora de `public/` para nao virarem URL adivinhavel. */
const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");

/**
 * Teto do arquivo guardado. Em serverless o corpo da requisicao tem limite
 * proprio (4,5 MB na Vercel), entao guardar mais do que isso falharia antes de
 * chegar aqui. Passando do teto, a transcricao e salva sem o audio em vez de
 * dar erro.
 */
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_AUDIO_BYTES ?? 4 * 1024 * 1024);

/** Maior pedaco devolvido numa unica resposta com `Range`. */
export const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

/** Quanto se le por vez ao servir o arquivo inteiro. */
const STREAM_CHUNK_BYTES = 256 * 1024;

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

export type AudioBackend = "local" | "blob" | "none";

/**
 * Onde os audios sao guardados:
 *
 * - `blob`  — Vercel Blob, quando o token existe. E o caminho de producao.
 * - `local` — disco, em desenvolvimento.
 * - `none`  — serverless sem Blob configurado. Nao ha disco que sobreviva a
 *             requisicao, entao o app roda sem guardar audio: a transcricao,
 *             a forma de onda e os falantes continuam funcionando, so nao da
 *             para reproduzir o original.
 */
export function audioBackend(): AudioBackend {
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
  if (process.env.VERCEL) return "none";
  return "local";
}

/**
 * Guarda o audio e devolve a referencia que vai para o banco: o nome do arquivo
 * (local) ou a URL do blob. Devolve null quando nao ha onde guardar — perder a
 * reproducao e melhor do que perder a transcricao.
 */
export async function saveAudio(id: string, file: File): Promise<string | null> {
  if (file.size > MAX_UPLOAD_BYTES) return null;

  const backend = audioBackend();
  if (backend === "none") return null;

  const fileName = `${id}.${extensionFor(file)}`;

  if (backend === "blob") {
    const { put } = await import("@vercel/blob");
    // O sufixo aleatorio deixa a URL nao adivinhavel, ja que o blob e publico.
    const blob = await put(`audios/${fileName}`, file, {
      access: "public",
      addRandomSuffix: true,
      contentType: file.type || "application/octet-stream",
    });
    return blob.url;
  }

  await mkdir(UPLOADS_DIR, { recursive: true });
  await writeFile(path.join(UPLOADS_DIR, fileName), Buffer.from(await file.arrayBuffer()));
  return fileName;
}

export async function deleteAudio(referencia: string | null): Promise<void> {
  if (!referencia) return;

  if (isBlobUrl(referencia)) {
    try {
      const { del } = await import("@vercel/blob");
      await del(referencia);
    } catch {
      // Blob ja removido ou token ausente: apagar o registro ainda deve valer.
    }
    return;
  }

  const alvo = resolveLocalPath(referencia);
  if (!alvo) return;

  try {
    await unlink(alvo);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/**
 * Onde o audio esta, do ponto de vista de quem vai responder a requisicao.
 * No Blob a resposta e um redirecionamento: o CDN da Vercel ja trata `Range`
 * sozinho e nao faz sentido passar os bytes pela funcao.
 */
export type AudioLocation =
  | { kind: "redirect"; url: string }
  | { kind: "file"; path: string; size: number; contentType: string };

export async function locateAudio(referencia: string | null): Promise<AudioLocation | null> {
  if (!referencia) return null;
  if (isBlobUrl(referencia)) return { kind: "redirect", url: referencia };

  const alvo = resolveLocalPath(referencia);
  if (!alvo) return null;

  try {
    const info = await stat(alvo);
    return { kind: "file", path: alvo, size: info.size, contentType: contentTypeFor(alvo) };
  } catch {
    return null;
  }
}

/** Le um intervalo fechado [start, end] de um arquivo local. */
export async function readAudioRange(
  file: Extract<AudioLocation, { kind: "file" }>,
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
 * Serve o arquivo inteiro sem carrega-lo todo na memoria. O stream e
 * pull-based: cada pedaco so e lido quando o consumidor pede o anterior.
 */
export function audioStream(
  file: Extract<AudioLocation, { kind: "file" }>,
): ReadableStream<Uint8Array> {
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
      await handle?.close();
      handle = null;
    },
  });
}

function isBlobUrl(referencia: string): boolean {
  return referencia.startsWith("http://") || referencia.startsWith("https://");
}

/**
 * Resolve o nome guardado no banco para um caminho absoluto, recusando
 * qualquer coisa que tente escapar da pasta de uploads.
 */
function resolveLocalPath(fileName: string): string | null {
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
