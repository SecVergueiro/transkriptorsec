"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";

import { speakerColor } from "@/lib/speakers";
import { formatClock } from "@/lib/time";
import type { Segment } from "@/lib/types";

/** Velocidades uteis para revisar transcricao. */
const SPEEDS = [1, 1.25, 1.5, 2] as const;
/** Salto das setas do teclado, em segundos. */
const SEEK_STEP = 5;

export type AudioPlayerHandle = {
  seek: (seconds: number) => void;
};

type Props = {
  src: string;
  duration: number;
  waveform: number[];
  segments: Segment[];
  onTimeUpdate?: (currentTime: number) => void;
};

export const AudioPlayer = forwardRef<AudioPlayerHandle, Props>(function AudioPlayer(
  { src, duration, waveform, segments, onTimeUpdate },
  ref,
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipId = useId();

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [failed, setFailed] = useState(false);

  // A duracao vem do banco, entao a barra funciona mesmo antes de o navegador
  // terminar de ler os metadados do arquivo.
  const [known, setKnown] = useState(duration);
  const total = known > 0 ? known : duration;
  const ratio = total > 0 ? Math.min(1, current / total) : 0;

  useImperativeHandle(ref, () => ({
    seek(seconds: number) {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = clamp(seconds, 0, total);
      void audio.play().catch(() => undefined);
    },
  }));

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = speed;
  }, [speed]);

  const handleTimeUpdate = useCallback(() => {
    const time = audioRef.current?.currentTime ?? 0;
    setCurrent(time);
    onTimeUpdate?.(time);
  }, [onTimeUpdate]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setFailed(true));
    else audio.pause();
  }, []);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = clamp(seconds, 0, total);
      setCurrent(audio.currentTime);
    },
    [total],
  );

  const onScrubberKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const audio = audioRef.current;
      if (!audio) return;

      switch (event.key) {
        case "ArrowRight":
          event.preventDefault();
          seekTo(audio.currentTime + SEEK_STEP);
          break;
        case "ArrowLeft":
          event.preventDefault();
          seekTo(audio.currentTime - SEEK_STEP);
          break;
        case "Home":
          event.preventDefault();
          seekTo(0);
          break;
        case "End":
          event.preventDefault();
          seekTo(total);
          break;
        case " ":
        case "Enter":
          event.preventDefault();
          toggle();
          break;
      }
    },
    [seekTo, toggle, total],
  );

  const bars = useMemo(() => normalizeWaveform(waveform), [waveform]);

  // Com um falante so, a faixa vira uma barra cheia sob a onda e passa a ser
  // lida como progresso de reproducao. Ela so informa algo a partir de dois.
  const speakerRibbon = useMemo(() => {
    if (total <= 0) return [];
    const distinct = new Set(
      segments.map((segment) => segment.speaker).filter((speaker) => speaker != null),
    );
    return distinct.size >= 2 ? buildRibbon(segments, total) : [];
  }, [segments, total]);

  return (
    <section
      aria-label="Reprodutor de audio"
      className="rounded-2xl border border-line bg-surface p-4 shadow-[0_1px_0_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.7)] sm:p-5"
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onTimeUpdate={handleTimeUpdate}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
        onLoadedMetadata={() => {
          const value = audioRef.current?.duration;
          if (value && Number.isFinite(value)) setKnown(value);
        }}
        className="sr-only"
      />

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pausar" : "Reproduzir"}
          className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-full bg-accent text-accent-ink transition-colors duration-200 hover:bg-accent-strong"
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>

        <div className="min-w-0 flex-1">
          <div
            role="slider"
            tabIndex={0}
            aria-label="Posicao do audio"
            aria-valuemin={0}
            aria-valuemax={Math.round(total)}
            aria-valuenow={Math.round(current)}
            aria-valuetext={`${formatClock(current)} de ${formatClock(total)}`}
            onKeyDown={onScrubberKeyDown}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              seekTo(((event.clientX - box.left) / box.width) * total);
            }}
            className="group relative cursor-pointer rounded-lg py-1"
          >
            <svg
              viewBox={`0 0 ${bars.length} 100`}
              preserveAspectRatio="none"
              aria-hidden
              className="block h-14 w-full sm:h-16"
            >
              <defs>
                <clipPath id={clipId}>
                  <rect x="0" y="0" width={bars.length * ratio} height="100" />
                </clipPath>
              </defs>

              {/* Camada de base: o audio ainda nao tocado. */}
              <g className="fill-line-strong transition-colors duration-200 group-hover:fill-ink-faint">
                <Bars bars={bars} />
              </g>
              {/* Mesma forma por cima, recortada no ponto atual. */}
              <g clipPath={`url(#${clipId})`} className="fill-accent">
                <Bars bars={bars} />
              </g>
            </svg>

            {speakerRibbon.length > 0 && (
              <div
                aria-hidden
                className="relative mt-1.5 h-1 overflow-hidden rounded-full bg-line"
              >
                {speakerRibbon.map((slice, index) => (
                  <span
                    key={index}
                    className="absolute inset-y-0"
                    style={{
                      left: `${slice.left}%`,
                      width: `${slice.width}%`,
                      backgroundColor: speakerColor(slice.speaker),
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <p className="font-mono text-xs tabular-nums text-ink-muted">
            <span className="text-ink">{formatClock(current)}</span>
            <span className="text-ink-faint"> / {formatClock(total)}</span>
          </p>

          <button
            type="button"
            onClick={() => setSpeed(nextSpeed(speed))}
            aria-label={`Velocidade de reproducao: ${speed}x. Clique para mudar.`}
            className="min-h-9 cursor-pointer rounded-lg border border-line px-2.5 font-mono text-xs tabular-nums text-ink-muted transition-colors duration-200 hover:border-line-strong hover:text-ink"
          >
            {speed}x
          </button>
        </div>
      </div>

      {failed && (
        <p className="mt-3 text-xs text-warning">
          Nao consegui carregar o audio guardado. A transcricao abaixo continua disponivel.
        </p>
      )}
    </section>
  );
});

function Bars({ bars }: { bars: number[] }) {
  return (
    <>
      {bars.map((peak, index) => {
        // Um minimo visivel para que o silencio apareca como fio, e nao como
        // um buraco na forma de onda.
        const height = Math.max(3, peak);
        return (
          <rect
            key={index}
            x={index + 0.15}
            y={50 - height / 2}
            width={0.7}
            height={height}
          />
        );
      })}
    </>
  );
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M5 3.5v9l7-4.5-7-4.5Z" fill="currentColor" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M5 3.5h2v9H5v-9Zm4 0h2v9H9v-9Z" fill="currentColor" />
    </svg>
  );
}

function nextSpeed(current: number): number {
  const index = SPEEDS.indexOf(current as (typeof SPEEDS)[number]);
  return SPEEDS[(index + 1) % SPEEDS.length];
}

/**
 * Garante que sempre exista forma de onda para desenhar. Transcricoes salvas
 * antes desse recurso, ou audio nao guardado, caem num tracado neutro em vez de
 * deixar um vazio na interface.
 */
function normalizeWaveform(waveform: number[]): number[] {
  if (waveform.length >= 8) return waveform;
  return Array.from({ length: 96 }, () => 12);
}

/**
 * Converte os segmentos numa faixa de porcentagens por falante, para mostrar
 * quem fala em que momento ao longo do audio.
 */
function buildRibbon(segments: Segment[], total: number) {
  const slices: { left: number; width: number; speaker: number }[] = [];

  for (const segment of segments) {
    if (segment.speaker == null) continue;

    const left = (segment.start / total) * 100;
    const width = ((segment.end - segment.start) / total) * 100;
    if (width <= 0) continue;

    const previous = slices[slices.length - 1];
    // Junta trechos vizinhos do mesmo falante para nao gerar centenas de
    // elementos de menos de um pixel.
    if (previous && previous.speaker === segment.speaker && left - (previous.left + previous.width) < 0.5) {
      previous.width = Math.min(100 - previous.left, left + width - previous.left);
      continue;
    }

    slices.push({ left, width: Math.min(width, 100 - left), speaker: segment.speaker });
  }

  return slices;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
