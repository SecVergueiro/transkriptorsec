import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { TranscriptDetail } from "@/components/TranscriptDetail";
import { prisma } from "@/lib/prisma";
import { toRecord } from "@/lib/records";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const row = await prisma.transcription.findUnique({
    where: { id },
    select: { title: true },
  });

  return { title: row ? `${row.title} — TranskriptorSec` : "Transcricao nao encontrada" };
}

export default async function TranscricaoPage({ params }: Props) {
  const { id } = await params;
  const row = await prisma.transcription.findUnique({ where: { id } });

  if (!row) notFound();

  return <TranscriptDetail record={toRecord(row)} />;
}
