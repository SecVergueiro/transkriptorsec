"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AudioPlayer, type AudioPlayerHandle } from "@/components/AudioPlayer";
import { EXPORT_FORMATS, speakerLabel, type ExportFormat } from "@/lib/exporters";
import { deviceLabel, languageLabel, modelLabel } from "@/lib/models";
import { speakerColor } from "@/lib/speakers";
import { formatClock, formatFileSize } from "@/lib/time";
import type { TranscriptionRecord } from "@/lib/types";

export function TranscriptDetail({ record }: { record: TranscriptionRecord }) {
  const router = useRouter();
  const playerRef = useRef<AudioPlayerHandle | null>(null);

  const [title, setTitle] = useState(record.title);
  const [notes, setNotes] = useState(record.notes ?? "");
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [copied, setCopied] = useState(false);

  const segments = record.segments;

  const patch = useCallback(
    async (data: Record<string, unknown>, notice: string) => {
      setError(null);
      try {
        const response = await fetch(`/api/transcriptions/${record.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error ?? "Nao consegui salvar.");
        }
        setSavedNotice(notice);
        router.refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [record.id, router],
  );

  // A confirmacao de salvo some sozinha para nao virar ruido permanente.
  useEffect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => setSavedNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [savedNotice]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  // Sair do estado de confirmacao sozinho evita deixar um botao "Confirmar"
  // armado na tela indefinidamente.
  useEffect(() => {
    if (!confirmingDelete) return;
    const timer = setTimeout(() => setConfirmingDelete(false), 5000);
    return () => clearTimeout(timer);
  }, [confirmingDelete]);

  const remove = useCallback(async () => {
    setDeleting(true);
    try {
      const response = await fetch(`/api/transcriptions/${record.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Nao consegui excluir.");
      router.push("/");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }, [record.id, router]);

  const onTimeUpdate = useCallback(
    (time: number) => {
      const index = segments.findIndex(
        (segment) => time >= segment.start && time < segment.end,
      );
      setActiveIndex(index);
    },
    [segments],
  );

  const speakers = useMemo(() => {
    const found = new Set<number>();
    for (const segment of segments) {
      if (segment.speaker != null) found.add(segment.speaker);
    }
    return [...found].sort((a, b) => a - b);
  }, [segments]);

  return (
    <div className="space-y-6">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm text-ink-muted transition-colors duration-200 hover:text-ink"
      >
        <span aria-hidden>&larr;</span> Todas as transcricoes
      </Link>

      <header className="space-y-3">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => {
            const trimmed = title.trim();
            if (!trimmed) {
              setTitle(record.title);
              return;
            }
            if (trimmed !== record.title) void patch({ title: trimmed }, "Titulo salvo");
          }}
          aria-label="Titulo da transcricao"
          className="-mx-3 w-[calc(100%+1.5rem)] rounded-xl border border-transparent bg-transparent px-3 py-1.5 text-3xl font-semibold tracking-tight transition-colors duration-200 hover:border-line focus:border-line-strong focus:bg-surface"
        />

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
          <Tag mono>{formatClock(record.duration)}</Tag>
          <Tag>{modelLabel(record.modelId)}</Tag>
          <Tag>{languageLabel(record.language)}</Tag>
          <Tag>{deviceLabel(record.device)}</Tag>
          <Tag mono>{formatFileSize(record.fileSize)}</Tag>
          <span className="truncate font-mono text-ink-faint" title={record.fileName}>
            {record.fileName}
          </span>
        </div>
      </header>

      {record.audioPath && (
        // O fundo sangra para fora do padding da pagina: sem ele, o conteudo
        // que rola por tras aparece nas bordas do player fixo.
        <div className="sticky top-0 z-20 -mx-6 bg-canvas/90 px-6 py-3 backdrop-blur-md">
          <AudioPlayer
            ref={playerRef}
            src={`/api/transcriptions/${record.id}/audio`}
            duration={record.duration}
            waveform={record.waveform}
            segments={segments}
            onTimeUpdate={onTimeUpdate}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1">
          {(Object.keys(EXPORT_FORMATS) as ExportFormat[]).map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => downloadExport(record, format)}
              className="min-h-9 cursor-pointer rounded-lg px-3 text-xs text-ink-muted transition-colors duration-200 hover:bg-surface-raised hover:text-ink"
            >
              {EXPORT_FORMATS[format].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(record.text);
            setCopied(true);
          }}
          className="cursor-pointer rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink-muted transition-colors duration-200 hover:border-line-strong hover:text-ink"
        >
          {copied ? "Texto copiado" : "Copiar texto"}
        </button>

        <div className="ml-auto flex items-center gap-2">
          {confirmingDelete && (
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="cursor-pointer rounded-xl px-3 py-2 text-xs text-ink-muted transition-colors duration-200 hover:text-ink"
            >
              Cancelar
            </button>
          )}
          <button
            type="button"
            onClick={() => (confirmingDelete ? void remove() : setConfirmingDelete(true))}
            disabled={deleting}
            className={`cursor-pointer rounded-xl border px-3 py-2 text-xs transition-colors duration-200 disabled:cursor-wait disabled:opacity-60 ${
              confirmingDelete
                ? "border-danger bg-danger/15 text-danger"
                : "border-line text-ink-muted hover:border-danger/50 hover:text-danger"
            }`}
          >
            {deleting
              ? "Excluindo..."
              : confirmingDelete
                ? "Confirmar exclusao"
                : "Excluir"}
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
        >
          {error}
        </p>
      )}
      {savedNotice && (
        <p role="status" className="text-xs text-accent">
          {savedNotice}
        </p>
      )}

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-ink-muted">Transcricao</h2>

          {speakers.length > 0 && (
            <ul className="flex flex-wrap items-center gap-3">
              {speakers.map((speaker) => (
                <li key={speaker} className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <span
                    aria-hidden
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: speakerColor(speaker) }}
                  />
                  {speakerLabel(speaker)}
                </li>
              ))}
            </ul>
          )}
        </div>

        {segments.length === 0 ? (
          <p className="whitespace-pre-wrap rounded-xl border border-line bg-surface p-5 text-[15px] leading-relaxed">
            {record.text || "Nenhum texto foi reconhecido neste audio."}
          </p>
        ) : (
          <ol className="overflow-hidden rounded-xl border border-line">
            {segments.map((segment, index) => {
              const active = index === activeIndex;
              const color = speakerColor(segment.speaker);
              const startsNewSpeaker =
                segment.speaker != null && segments[index - 1]?.speaker !== segment.speaker;

              return (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => playerRef.current?.seek(segment.start)}
                    disabled={!record.audioPath}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full gap-3 border-b border-line px-4 py-3 text-left transition-colors duration-200 last:border-b-0 ${
                      active ? "bg-accent/10" : "bg-surface hover:bg-surface-raised"
                    } ${record.audioPath ? "cursor-pointer" : "cursor-default"}`}
                  >
                    {/* Marcador do falante, que tambem sinaliza o trecho ativo. */}
                    <span
                      aria-hidden
                      className="mt-0.5 w-0.5 shrink-0 self-stretch rounded-full transition-opacity duration-200"
                      style={{
                        backgroundColor: segment.speaker == null ? "transparent" : color,
                        opacity: active ? 1 : 0.45,
                      }}
                    />

                    <span className="w-12 shrink-0 pt-0.5 font-mono text-xs tabular-nums text-ink-faint">
                      {formatClock(segment.start)}
                    </span>

                    <span className="min-w-0 flex-1">
                      {startsNewSpeaker && (
                        <span
                          className="mb-0.5 block text-xs font-medium"
                          style={{ color }}
                        >
                          {speakerLabel(segment.speaker)}
                        </span>
                      )}
                      <span className="block text-[15px] leading-relaxed">{segment.text}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section>
        <label className="block">
          <span className="text-sm font-medium text-ink-muted">Anotacoes</span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={() => {
              if (notes.trim() !== (record.notes ?? "")) {
                void patch({ notes }, "Anotacoes salvas");
              }
            }}
            rows={4}
            placeholder="Contexto, pendencias, o que fazer com esse audio..."
            className="mt-2 w-full resize-y rounded-xl border border-line bg-surface p-4 text-sm leading-relaxed transition-colors duration-200 placeholder:text-ink-faint focus:border-line-strong"
          />
        </label>
      </section>
    </div>
  );
}

function Tag({ children, mono }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <span
      className={`rounded-md border border-line bg-surface px-1.5 py-0.5 text-ink-muted ${
        mono ? "font-mono tabular-nums" : ""
      }`}
    >
      {children}
    </span>
  );
}

function downloadExport(record: TranscriptionRecord, format: ExportFormat) {
  const { build, extension, mimeType } = EXPORT_FORMATS[format];

  // Sem segmentos ainda da para exportar: o texto corrido vira um trecho unico
  // cobrindo o audio inteiro, em vez de gerar um arquivo vazio.
  const segments = record.segments.length
    ? record.segments
    : [{ start: 0, end: record.duration, text: record.text, speaker: null }];

  const content = build(segments);
  const suffix = format === "timestamped" ? "-com-tempos" : "";

  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `${slugify(record.title) || "transcricao"}${suffix}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // tira os acentos separados pelo NFD
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
