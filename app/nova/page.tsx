import type { Metadata } from "next";

import { TranscriberPanel } from "@/components/TranscriberPanel";

export const metadata: Metadata = {
  title: "Nova transcricao — TranskriptorSec",
};

export default function NovaTranscricaoPage() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Nova transcricao</h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
          O modelo roda no seu navegador. O primeiro uso baixa os pesos uma vez; depois
          disso funciona ate sem internet.
        </p>
      </div>

      <TranscriberPanel />
    </div>
  );
}
