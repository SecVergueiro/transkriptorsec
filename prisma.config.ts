import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "prisma/config";

/**
 * Banco local, no proprio repositorio. Serve de padrao para que um clone novo
 * rode com `npm install && npx prisma migrate dev`, sem precisar criar um .env
 * antes.
 */
const DEFAULT_DATABASE_URL = "file:./prisma/dev.db";

// O Prisma 7 nao le mais o .env automaticamente. Em tempo de execucao quem faz
// isso e o Next; aqui e so para os comandos de CLI (migrate, studio, etc).
const envFile = path.join(__dirname, ".env");
if (!process.env.DATABASE_URL && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  schema: path.join("prisma", "schema.prisma"),
  migrations: {
    path: path.join("prisma", "migrations"),
  },
  datasource: {
    url: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  },
});
