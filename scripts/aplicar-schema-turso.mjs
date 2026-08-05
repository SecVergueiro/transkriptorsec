/**
 * Aplica prisma/schema-completo.sql num banco Turso.
 *
 * Existe porque a CLI do Prisma nao reconhece o esquema libsql:// e responde
 * P1013, entao `prisma migrate deploy` nao funciona contra o Turso. Veja
 * docs/DEPLOY.md.
 *
 *   npm run db:turso
 *
 * Le DATABASE_URL e DATABASE_AUTH_TOKEN do ambiente ou do .env local. O token
 * nunca e impresso.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { createClient } from "@libsql/client";

const envFile = path.join(process.cwd(), ".env");
if (!process.env.DATABASE_URL && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const url = process.env.DATABASE_URL;
const authToken = process.env.DATABASE_AUTH_TOKEN;

if (!url) {
  console.error("Faltou DATABASE_URL. Coloque no .env ou no ambiente.");
  process.exit(1);
}

if (!url.startsWith("libsql://")) {
  console.error(
    `DATABASE_URL aponta para "${url}", que nao e um banco Turso.\n` +
      "Para o banco local use as migracoes normais: npm run db:migrate",
  );
  process.exit(1);
}

if (!authToken) {
  console.error(
    "Faltou DATABASE_AUTH_TOKEN.\n" +
      "Gere com: turso db tokens create <nome-do-banco>\n" +
      "e coloque no .env (que e ignorado pelo git).",
  );
  process.exit(1);
}

const arquivo = path.join(process.cwd(), "prisma", "schema-completo.sql");
const sql = readFileSync(arquivo, "utf8");

// O cliente executa um comando por vez; o arquivo tem varios.
const comandos = sql
  .split(";")
  .map((c) => c.trim())
  .filter((c) => c && !c.split("\n").every((linha) => linha.trim().startsWith("--")));

/** Le a permissao declarada no JWT, sem revelar o token. */
function permissaoDoToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    if (payload.a === "ro") return "somente leitura";
    if (payload.a === "rw") return "leitura e escrita";
    return payload.a ? `"${payload.a}"` : "acesso completo";
  } catch {
    return "nao foi possivel ler";
  }
}

// Mostra o host e a permissao sem expor o token.
console.log(`banco:     ${new URL(url).host}`);
console.log(`permissao: ${permissaoDoToken(authToken)}`);
console.log(`schema:    ${comandos.length} comandos\n`);

const client = createClient({ url, authToken });

try {
  for (const comando of comandos) {
    const resumo = comando.replace(/\s+/g, " ").slice(0, 60);
    try {
      await client.execute(comando);
      console.log(`  ok      ${resumo}...`);
    } catch (erro) {
      const mensagem = String(erro?.message ?? erro);

      // Reaplicar o schema num banco que ja tem as tabelas nao e um erro.
      if (/already exists/i.test(mensagem)) {
        console.log(`  existe  ${resumo}...`);
        continue;
      }

      // O erro mais comum aqui e token so-leitura, e o stack trace nao ajuda.
      if (erro?.code === "BLOCKED" || /write permission|forbidden/i.test(mensagem)) {
        console.error(`\nO token nao tem permissao de escrita: ${permissaoDoToken(authToken)}`);
        console.error(
          "Crie um com acesso completo. Na CLI o padrao ja e completo:\n" +
            "  turso db tokens create <nome-do-banco> -e none\n" +
            "No painel, escolha Full Access em vez de Read Only ao gerar.",
        );
        process.exit(1);
      }

      throw erro;
    }
  }

  const { rows } = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
  );
  console.log(`\ntabelas no banco: ${rows.map((r) => r.name).join(", ")}`);
  console.log("schema aplicado.");
} finally {
  client.close();
}
