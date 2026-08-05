import Link from "next/link";

import { WaveformStrip } from "@/components/WaveformStrip";
import { deviceLabel, languageLabel, modelLabel } from "@/lib/models";
import { prisma } from "@/lib/prisma";
import { toRecord } from "@/lib/records";
import { formatClock } from "@/lib/time";

// A lista sai do banco a cada visita: nada aqui pode ser pre-renderizado.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const rows = await prisma.transcription.findMany({ orderBy: { createdAt: "desc" } });
  const records = rows.map(toRecord);

  const totalDuration = records.reduce((sum, record) => sum + record.duration, 0);
  const withSpeakers = records.filter((record) => record.speakerCount > 1).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Transcricoes</h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            {records.length === 0
              ? "Nenhuma transcricao ainda."
              : "Tudo processado no seu navegador, guardado localmente."}
          </p>
        </div>

        {records.length > 0 && (
          <dl className="flex items-center gap-6">
            <Stat label={records.length === 1 ? "arquivo" : "arquivos"} value={String(records.length)} />
            <Stat label="de audio" value={formatClock(totalDuration)} />
            {withSpeakers > 0 && <Stat label="com falantes" value={String(withSpeakers)} />}
          </dl>
        )}
      </div>

      {records.length === 0 ? (
        <EmptyState />
      ) : (
        <ul className="space-y-3">
          {records.map((record) => (
            <li key={record.id}>
              <Link
                href={`/transcricoes/${record.id}`}
                className="group block overflow-hidden rounded-xl border border-line bg-surface transition-colors duration-200 hover:border-line-strong hover:bg-surface-raised"
              >
                <WaveformStrip
                  peaks={record.waveform}
                  className="h-8 fill-line-strong transition-colors duration-200 group-hover:fill-accent/60"
                />

                <div className="p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h2 className="font-medium">{record.title}</h2>
                    <time
                      dateTime={record.createdAt}
                      className="font-mono text-xs tabular-nums text-ink-faint"
                    >
                      {formatDate(record.createdAt)}
                    </time>
                  </div>

                  <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-ink-muted">
                    {record.text || "Sem texto reconhecido."}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <Tag mono>{formatClock(record.duration)}</Tag>
                    <Tag>{modelLabel(record.modelId)}</Tag>
                    <Tag>{languageLabel(record.language)}</Tag>
                    <Tag>{deviceLabel(record.device)}</Tag>
                    {record.speakerCount > 0 && (
                      <Tag>
                        {record.speakerCount}{" "}
                        {record.speakerCount === 1 ? "falante" : "falantes"}
                      </Tag>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dd className="font-mono text-xl tabular-nums leading-none">{value}</dd>
      <dt className="mt-1 text-xs text-ink-faint">{label}</dt>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-surface/40 px-6 py-16 text-center">
      <span
        aria-hidden
        className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-line bg-surface text-accent"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
          <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M3 10v4" />
            <path d="M7.5 6v12" />
            <path d="M12 3v18" />
            <path d="M16.5 7v10" />
            <path d="M21 10.5v3" />
          </g>
        </svg>
      </span>

      <h2 className="mt-4 text-lg font-medium">Comece enviando um audio</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
        O modelo e baixado uma vez e fica no cache do navegador. A partir dai a
        transcricao roda offline, na sua propria maquina.
      </p>
      <Link
        href="/nova"
        className="mt-6 inline-block rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-colors duration-200 hover:bg-accent-strong"
      >
        Nova transcricao
      </Link>
    </div>
  );
}

function Tag({ children, mono }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <span
      className={`rounded-md border border-line bg-canvas px-1.5 py-0.5 text-ink-faint ${
        mono ? "font-mono tabular-nums" : ""
      }`}
    >
      {children}
    </span>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}
