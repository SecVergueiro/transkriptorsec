import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "TranskriptorSec — transcricao de audio no navegador",
  description:
    "Transcreve audio com Whisper rodando no proprio navegador, separa falantes e exporta legendas SRT e VTT.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="relative flex min-h-full flex-col font-sans">
        {/* Brilho sutil no topo, so para o fundo nao ser um preto morto. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(94,234,212,0.07),transparent_70%)]"
        />

        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
        >
          Ir para o conteudo
        </a>

        <header className="relative z-30 border-b border-line/80 bg-canvas/80 backdrop-blur-md">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-4">
            <Link href="/" className="flex items-center gap-2.5" aria-label="TranskriptorSec, inicio">
              <span
                aria-hidden
                className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-accent-ink"
              >
                <WaveIcon />
              </span>
              <span className="text-[15px] font-semibold tracking-tight">TranskriptorSec</span>
            </Link>

            <nav className="flex items-center gap-1 text-sm">
              <Link
                href="/"
                className="rounded-lg px-3 py-1.5 text-ink-muted transition-colors duration-200 hover:bg-surface hover:text-ink"
              >
                Transcricoes
              </Link>
              <Link
                href="/nova"
                className="rounded-lg bg-accent px-3 py-1.5 font-medium text-accent-ink transition-colors duration-200 hover:bg-accent-strong"
              >
                Nova transcricao
              </Link>
            </nav>
          </div>
        </header>

        <main
          id="conteudo"
          className="relative mx-auto w-full max-w-5xl flex-1 px-6 py-10 sm:py-12"
        >
          {children}
        </main>

        <footer className="relative border-t border-line">
          <p className="mx-auto w-full max-w-5xl px-6 py-5 text-xs leading-relaxed text-ink-faint">
            O audio e transcrito dentro do navegador, com Whisper via WebGPU. Nenhum
            servico externo de IA recebe o seu arquivo.
          </p>
        </footer>
      </body>
    </html>
  );
}

function WaveIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M2 6.5v3" />
        <path d="M5 4v8" />
        <path d="M8 2v12" />
        <path d="M11 4.5v7" />
        <path d="M14 6.5v3" />
      </g>
    </svg>
  );
}
