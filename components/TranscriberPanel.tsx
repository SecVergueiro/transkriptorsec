"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { ACCEPTED_AUDIO_TYPES, decodeAudioFile, titleFromFileName } from "@/lib/audio";
import { DEFAULT_MODEL_ID, LANGUAGES, MODELS, deviceLabel } from "@/lib/models";
import { formatClock, formatFileSize } from "@/lib/time";
import type {
  Device,
  TranscriptionRecord,
  TranscriptionResult,
  WorkerRequest,
  WorkerResponse,
} from "@/lib/types";

type Settings = {
  modelId: string;
  language: string | null;
  diarize: boolean;
  keepAudio: boolean;
};

type JobStatus =
  | "aguardando"
  | "decodificando"
  | "carregando-modelo"
  | "transcrevendo"
  | "identificando-falantes"
  | "finalizando"
  | "salvando"
  | "concluido"
  | "erro";

type Job = {
  id: string;
  file: File;
  title: string;
  settings: Settings;
  status: JobStatus;
  partial: string;
  duration: number | null;
  /** Avanco dentro do estagio atual, de 0 a 1. */
  progress: number;
  peaks: number[];
  recordId: string | null;
  error: string | null;
};

const STATUS_LABEL: Record<JobStatus, string> = {
  aguardando: "Na fila",
  decodificando: "Lendo o audio",
  "carregando-modelo": "Carregando o modelo",
  transcrevendo: "Transcrevendo",
  "identificando-falantes": "Identificando falantes",
  finalizando: "Finalizando",
  salvando: "Salvando",
  concluido: "Concluido",
  erro: "Erro",
};

const ACTIVE_STATUSES: JobStatus[] = [
  "decodificando",
  "carregando-modelo",
  "transcrevendo",
  "identificando-falantes",
  "finalizando",
  "salvando",
];

export function TranscriberPanel() {
  const router = useRouter();

  const [settings, setSettings] = useState<Settings>({
    modelId: DEFAULT_MODEL_ID,
    language: "portuguese",
    diarize: false,
    keepAudio: true,
  });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [device, setDevice] = useState<Device | null>(null);
  const [downloads, setDownloads] = useState<Record<string, number>>({});
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  // Cada trabalho enviado ao worker espera por um `done` ou um `error`.
  const pendingRef = useRef(new Map<string, PendingJob>());
  // Espelho da fila para ler de dentro de callbacks sem recriar closures.
  const jobsRef = useRef<Job[]>([]);
  // A fila roda um audio por vez: dois modelos grandes ao mesmo tempo
  // travariam a GPU e a memoria.
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  useEffect(() => {
    const worker = new Worker(new URL("../workers/transcriber.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    const onMessage = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;

      switch (message.type) {
        case "device":
          setDevice(message.device);
          break;

        case "download":
          setDownloads((previous) => ({ ...previous, [message.file]: message.progress }));
          break;

        case "ready":
          setDownloads({});
          break;

        case "status":
          // Cada estagio conta o proprio avanco de zero.
          updateJob(setJobs, message.jobId, { status: message.stage, progress: 0 });
          break;

        case "progress":
          updateJob(setJobs, message.jobId, { progress: message.ratio });
          break;

        case "partial":
          updateJob(setJobs, message.jobId, { partial: message.text });
          break;

        case "done": {
          setDownloads({});
          const pending = pendingRef.current.get(message.jobId);
          pendingRef.current.delete(message.jobId);
          pending?.resolve(message.result);
          break;
        }

        case "error": {
          if (!message.jobId) {
            setFatalError(message.message);
            break;
          }
          const pending = pendingRef.current.get(message.jobId);
          pendingRef.current.delete(message.jobId);
          pending?.reject(new Error(message.message));
          break;
        }
      }
    };

    const onError = () => {
      setFatalError(
        "O motor de transcricao nao pode ser iniciado. Recarregue a pagina e tente de novo.",
      );
      // Sem isso os trabalhos em voo esperariam por um `done` que nunca chega e
      // a fila inteira ficaria parada.
      for (const [, pending] of pendingRef.current) {
        pending.reject(new Error("O motor de transcricao parou de responder."));
      }
      pendingRef.current.clear();
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    return () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const transcribeOnWorker = useCallback(
    (job: Job, audio: Float32Array, duration: number): Promise<TranscriptionResult> => {
      const worker = workerRef.current;
      if (!worker) return Promise.reject(new Error("O motor de transcricao nao esta pronto."));

      return new Promise<TranscriptionResult>((resolve, reject) => {
        pendingRef.current.set(job.id, { resolve, reject });

        const request: WorkerRequest = {
          type: "transcribe",
          jobId: job.id,
          audio,
          duration,
          modelId: job.settings.modelId,
          language: job.settings.language,
          diarize: job.settings.diarize,
        };
        // Transferir o buffer evita copiar dezenas de MB de PCM.
        worker.postMessage(request, [audio.buffer]);
      });
    },
    [],
  );

  const processJob = useCallback(
    async (job: Job) => {
      try {
        updateJob(setJobs, job.id, { status: "decodificando", error: null, progress: 0 });
        const { audio, duration, peaks } = await decodeAudioFile(job.file);
        updateJob(setJobs, job.id, { duration, peaks });

        const result = await transcribeOnWorker(job, audio, duration);

        updateJob(setJobs, job.id, { status: "salvando" });
        const record = await saveTranscription({ ...job, peaks }, result);

        updateJob(setJobs, job.id, { status: "concluido", recordId: record.id });
        router.refresh();
      } catch (error) {
        pendingRef.current.delete(job.id);
        updateJob(setJobs, job.id, {
          status: "erro",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [router, transcribeOnWorker],
  );

  const enqueue = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      setFatalError(null);

      const newJobs: Job[] = files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        title: titleFromFileName(file.name),
        // As opcoes valem para os arquivos enviados agora; mudar depois nao
        // deve alterar o que ja esta na fila.
        settings,
        status: "aguardando",
        partial: "",
        duration: null,
        progress: 0,
        peaks: [],
        recordId: null,
        error: null,
      }));

      setJobs((previous) => [...previous, ...newJobs]);

      for (const job of newJobs) {
        queueRef.current = queueRef.current.then(() => processJob(job));
      }
    },
    [processJob, settings],
  );

  const retry = useCallback(
    (jobId: string) => {
      const job = jobsRef.current.find((item) => item.id === jobId);
      if (!job) return;

      const restarted: Job = {
        ...job,
        status: "aguardando",
        partial: "",
        progress: 0,
        error: null,
      };
      setJobs((previous) => previous.map((item) => (item.id === jobId ? restarted : item)));
      queueRef.current = queueRef.current.then(() => processJob(restarted));
    },
    [processJob],
  );

  const preload = useCallback(() => {
    const request: WorkerRequest = {
      type: "load",
      modelId: settings.modelId,
      diarize: settings.diarize,
    };
    workerRef.current?.postMessage(request);
  }, [settings.diarize, settings.modelId]);

  const busy = jobs.some((job) => ACTIVE_STATUSES.includes(job.status));
  const downloadProgress = useMemo(() => averageProgress(downloads), [downloads]);

  return (
    <div className="space-y-6">
      <SettingsCard
        settings={settings}
        onChange={setSettings}
        device={device}
        onPreload={preload}
      />

      <Dropzone
        dragging={dragging}
        onDraggingChange={setDragging}
        onFiles={enqueue}
        disabled={!!fatalError}
      />

      {downloadProgress !== null && (
        <ProgressBar
          label="Baixando o modelo (so na primeira vez)"
          percent={downloadProgress}
        />
      )}

      {fatalError && (
        <p className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
          {fatalError}
        </p>
      )}

      {jobs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-ink-muted">
              Fila {busy && <span className="text-ink-faint">— processando</span>}
            </h2>
            {!busy && (
              <button
                type="button"
                onClick={() => setJobs([])}
                className="cursor-pointer text-xs text-ink-faint underline-offset-4 transition-colors duration-200 hover:text-ink hover:underline"
              >
                Limpar
              </button>
            )}
          </div>

          <ul className="space-y-3">
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} onRetry={() => retry(job.id)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type PendingJob = {
  resolve: (result: TranscriptionResult) => void;
  reject: (error: Error) => void;
};

function SettingsCard({
  settings,
  onChange,
  device,
  onPreload,
}: {
  settings: Settings;
  onChange: (settings: Settings) => void;
  device: Device | null;
  onPreload: () => void;
}) {
  const model = MODELS.find((item) => item.id === settings.modelId);

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Opcoes</h2>

        <span className="flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-xs text-ink-muted">
          <span
            aria-hidden
            className={`h-1.5 w-1.5 rounded-full ${
              device === "webgpu"
                ? "bg-accent"
                : device === "wasm"
                  ? "bg-warning"
                  : "bg-ink-faint motion-safe:animate-pulse"
            }`}
          />
          {device ? deviceLabel(device) : "Detectando o hardware"}
        </span>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-ink-muted">Modelo</span>
          <select
            value={settings.modelId}
            onChange={(event) => onChange({ ...settings, modelId: event.target.value })}
            className="mt-1.5 w-full cursor-pointer rounded-lg border border-line bg-canvas px-3 py-2 text-sm transition-colors duration-200 hover:border-line-strong"
          >
            {MODELS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label} ({item.size})
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-xs text-ink-muted">Idioma</span>
          <select
            value={settings.language ?? "auto"}
            onChange={(event) =>
              onChange({
                ...settings,
                language: event.target.value === "auto" ? null : event.target.value,
              })
            }
            className="mt-1.5 w-full cursor-pointer rounded-lg border border-line bg-canvas px-3 py-2 text-sm transition-colors duration-200 hover:border-line-strong"
          >
            {LANGUAGES.map((item) => (
              <option key={item.value ?? "auto"} value={item.value ?? "auto"}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {model && <p className="mt-2.5 text-xs leading-relaxed text-ink-faint">{model.description}</p>}

      <div className="mt-4 space-y-3 border-t border-line pt-4">
        <Checkbox
          checked={settings.diarize}
          onChange={(diarize) => onChange({ ...settings, diarize })}
          label="Separar falantes"
          hint="Pouco confiavel: nos testes acerta perto do acaso com duas pessoas. Baixa um modelo extra e deixa o processamento mais lento."
        />
        <Checkbox
          checked={settings.keepAudio}
          onChange={(keepAudio) => onChange({ ...settings, keepAudio })}
          label="Guardar o audio"
          hint="Permite ouvir o original junto da transcricao depois."
        />
      </div>

      <button
        type="button"
        onClick={onPreload}
        className="mt-4 cursor-pointer rounded-lg border border-line px-3 py-1.5 text-xs text-ink-muted transition-colors duration-200 hover:border-line-strong hover:text-ink"
      >
        Baixar o modelo agora
      </button>
    </section>
  );
}

function Checkbox({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 cursor-pointer accent-[var(--color-accent)]"
      />
      <span className="text-sm">
        {label}
        <span className="mt-0.5 block text-xs text-ink-faint">{hint}</span>
      </span>
    </label>
  );
}

function Dropzone({
  dragging,
  onDraggingChange,
  onFiles,
  disabled,
}: {
  dragging: boolean;
  onDraggingChange: (dragging: boolean) => void;
  onFiles: (files: File[]) => void;
  disabled: boolean;
}) {
  return (
    <label
      onDragOver={(event) => {
        event.preventDefault();
        onDraggingChange(true);
      }}
      onDragLeave={() => onDraggingChange(false)}
      onDrop={(event) => {
        event.preventDefault();
        onDraggingChange(false);
        onFiles(Array.from(event.dataTransfer.files));
      }}
      className={`block cursor-pointer rounded-2xl border border-dashed px-6 py-14 text-center transition-colors duration-200 ${
        dragging
          ? "border-accent bg-accent/[0.07]"
          : "border-line-strong bg-surface/40 hover:bg-surface"
      } ${disabled ? "pointer-events-none opacity-50" : ""}`}
    >
      <input
        type="file"
        accept={ACCEPTED_AUDIO_TYPES}
        multiple
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />

      <span
        aria-hidden
        className={`mx-auto grid h-12 w-12 place-items-center rounded-xl border transition-colors duration-200 ${
          dragging
            ? "border-accent/50 bg-accent/10 text-accent"
            : "border-line bg-surface text-ink-faint"
        }`}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M12 16V4m0 0L8 8m4-4 4 4"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </span>

      <p className="mt-4 font-medium">
        {dragging ? "Solte para transcrever" : "Arraste audios aqui ou clique para escolher"}
      </p>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-muted">
        Pode enviar varios de uma vez: eles entram numa fila e sao transcritos em sequencia.
      </p>
    </label>
  );
}

function JobCard({ job, onRetry }: { job: Job; onRetry: () => void }) {
  const active = ACTIVE_STATUSES.includes(job.status);
  // Ler o arquivo e salvar sao rapidos e nao reportam avanco: uma barra
  // indeterminada e mais honesta do que uma barra parada em zero.
  const measurable = job.status === "transcrevendo" || job.status === "identificando-falantes";

  return (
    <li className="overflow-hidden rounded-xl border border-line bg-surface">
      {job.peaks.length > 0 && (
        <MiniWaveform
          peaks={job.peaks}
          // Ao terminar, a onda fica inteira preenchida: o cartao vira o
          // registro visual do que foi transcrito.
          progress={job.status === "concluido" ? 1 : measurable ? job.progress : 0}
        />
      )}

      <div className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="truncate font-medium">{job.title}</p>
          <StatusBadge status={job.status} />
        </div>

        <p className="mt-1 font-mono text-xs tabular-nums text-ink-faint">
          {formatFileSize(job.file.size)}
          {job.duration != null && ` · ${formatClock(job.duration)}`}
        </p>

        {active && (
          <div className="mt-3">
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="text-ink-muted">{STATUS_LABEL[job.status]}</span>
              {measurable && (
                <span className="font-mono tabular-nums text-ink-faint">
                  {Math.round(job.progress * 100)}%
                </span>
              )}
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-line">
              {measurable ? (
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
                  style={{ width: `${Math.max(2, job.progress * 100)}%` }}
                />
              ) : (
                <div className="h-full w-1/3 rounded-full bg-accent motion-safe:animate-pulse" />
              )}
            </div>
          </div>
        )}

        {job.partial && (job.status === "transcrevendo" || job.status === "finalizando") && (
          <p
            aria-live="polite"
            className="mt-3 line-clamp-3 rounded-lg border border-line bg-canvas p-3 text-sm leading-relaxed text-ink-muted"
          >
            {job.partial}
          </p>
        )}

        {job.status === "erro" && (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-danger">{job.error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-xs transition-colors duration-200 hover:border-line-strong"
            >
              Tentar de novo
            </button>
          </div>
        )}

        {job.status === "concluido" && job.recordId && (
          <Link
            href={`/transcricoes/${job.recordId}`}
            className="mt-3 inline-flex items-center gap-1 text-sm text-accent underline-offset-4 hover:underline"
          >
            Ver transcricao
            <span aria-hidden>&rarr;</span>
          </Link>
        )}
      </div>
    </li>
  );
}

/** Forma de onda compacta no topo do cartao, preenchida conforme o avanco. */
function MiniWaveform({ peaks, progress }: { peaks: number[]; progress: number }) {
  const clipId = useId();

  return (
    <svg
      viewBox={`0 0 ${peaks.length} 100`}
      preserveAspectRatio="none"
      aria-hidden
      className="block h-10 w-full bg-canvas"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={peaks.length * progress} height="100" />
        </clipPath>
      </defs>
      <g className="fill-line-strong">
        <MiniBars peaks={peaks} />
      </g>
      <g clipPath={`url(#${clipId})`} className="fill-accent">
        <MiniBars peaks={peaks} />
      </g>
    </svg>
  );
}

function MiniBars({ peaks }: { peaks: number[] }) {
  return (
    <>
      {peaks.map((peak, index) => {
        const height = Math.max(3, peak);
        return (
          <rect key={index} x={index + 0.2} y={50 - height / 2} width={0.6} height={height} />
        );
      })}
    </>
  );
}

function StatusBadge({ status }: { status: JobStatus }) {
  const tone =
    status === "erro"
      ? "border-danger/40 text-danger"
      : status === "concluido"
        ? "border-accent/40 text-accent"
        : "border-line text-ink-muted";

  return (
    <span className={`rounded-md border px-2 py-0.5 text-xs ${tone}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function ProgressBar({ label, percent }: { label: string; percent: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-ink-muted">{label}</span>
        <span className="font-mono tabular-nums text-ink-faint">{Math.round(percent)}%</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
    </div>
  );
}

function updateJob(
  setJobs: React.Dispatch<React.SetStateAction<Job[]>>,
  jobId: string,
  patch: Partial<Job>,
) {
  setJobs((previous) =>
    previous.map((job) => (job.id === jobId ? { ...job, ...patch } : job)),
  );
}

/** Media do progresso dos arquivos do modelo que ainda estao baixando. */
function averageProgress(downloads: Record<string, number>): number | null {
  const values = Object.values(downloads);
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function saveTranscription(
  job: Job,
  result: TranscriptionResult,
): Promise<TranscriptionRecord> {
  const form = new FormData();
  form.append(
    "payload",
    JSON.stringify({
      title: job.title,
      fileName: job.file.name,
      mimeType: job.file.type,
      fileSize: job.file.size,
      duration: result.duration,
      modelId: result.modelId,
      language: result.language,
      device: result.device,
      text: result.text,
      segments: result.segments,
      speakerCount: result.speakerCount,
      waveform: job.peaks,
    }),
  );

  if (job.settings.keepAudio) form.append("audio", job.file);

  const response = await fetch("/api/transcriptions", { method: "POST", body: form });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? "Nao consegui salvar a transcricao.");
  }

  return response.json();
}
