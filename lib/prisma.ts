import { PrismaLibSql } from "@prisma/adapter-libsql";

import { PrismaClient } from "@/generated/prisma/client";

/** Banco local, dentro do repositorio, quando nada for configurado. */
const DEFAULT_DATABASE_URL = "file:./prisma/dev.db";

/**
 * Remove aspas que envolvam o valor inteiro.
 *
 * No `.env` escrevemos `DATABASE_URL="libsql://..."` e o dotenv descarta as
 * aspas ao ler. Quem copia essa linha para o painel da Vercel acaba colando as
 * aspas junto, e elas passam a fazer parte do valor: o adapter recebe
 * `"libsql://..."` com as aspas e responde `URL_INVALID`. Como aspas nas pontas
 * nunca sao legitimas nem numa URL nem num JWT, descartar aqui e seguro.
 */
function semAspas(valor: string) {
  const limpo = valor.trim();
  const aspa = limpo[0];
  if ((aspa === '"' || aspa === "'") && limpo.length > 1 && limpo.at(-1) === aspa) {
    return limpo.slice(1, -1);
  }
  return limpo;
}

// O Next recria os modulos a cada recompilacao em dev; sem esse cache global
// abririamos uma conexao nova a cada alteracao de arquivo.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * O mesmo adapter atende os dois ambientes: `file:` para o SQLite local e
 * `libsql:` para o Turso em producao. Por isso o schema nao precisa mudar de
 * provider entre desenvolvimento e nuvem, e um clone novo roda sem configurar
 * nada.
 */
function createPrismaClient() {
  const url = semAspas(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL);
  const authToken = process.env.DATABASE_AUTH_TOKEN
    ? semAspas(process.env.DATABASE_AUTH_TOKEN)
    : undefined;

  const adapter = new PrismaLibSql({
    url,
    // O token so existe no Turso; num arquivo local ele nao se aplica.
    ...(authToken ? { authToken } : {}),
  });

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
