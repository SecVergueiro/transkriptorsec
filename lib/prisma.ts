import { PrismaLibSql } from "@prisma/adapter-libsql";

import { PrismaClient } from "@/generated/prisma/client";

/** Banco local, dentro do repositorio, quando nada for configurado. */
const DEFAULT_DATABASE_URL = "file:./prisma/dev.db";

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
  const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const authToken = process.env.DATABASE_AUTH_TOKEN;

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
