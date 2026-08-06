# Deploy

O app é feito para rodar em serverless sem nenhuma adaptação de código: o
adapter libSQL atende tanto o arquivo local quanto o Turso, e `lib/storage.ts`
escolhe onde guardar o áudio conforme as variáveis presentes.

São três passos. O único obrigatório é o banco.

## 1. Banco (obrigatório) — Turso

Serverless não tem disco que sobreviva à requisição, então o SQLite em arquivo
não serve. O [Turso](https://turso.tech) é SQLite distribuído: o mesmo schema, o
mesmo adapter, sem mudar nada no código.

1. Crie a conta (dá para entrar com o GitHub) e crie um banco.
2. Gere um token: `turso db tokens create <nome-do-banco>`, ou pegue no painel.
3. **Aplique o schema.** Ponha a URL e o token no `.env` local (que é ignorado
   pelo git) e rode:

   ```bash
   npm run db:turso
   ```

   O script aplica [`prisma/schema-completo.sql`](../prisma/schema-completo.sql)
   e é seguro repetir: comandos cujas tabelas já existem são pulados. Ele se
   recusa a rodar se a `DATABASE_URL` não for `libsql://`, para não confundir
   com o banco local.

   Se preferir sem o script, cole o mesmo SQL no shell do banco:

   ```bash
   turso db shell <nome-do-banco> < prisma/schema-completo.sql
   ```

> **Por que não `prisma migrate deploy`?** A CLI do Prisma não reconhece o
> esquema `libsql://` — ela responde `P1013: The provided database string is
> invalid`. Migrações continuam funcionando normalmente no banco local; para o
> Turso, o schema é aplicado como SQL. Depois de qualquer mudança no
> `schema.prisma`, gere o SQL de novo com:
>
> ```bash
> npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script -o prisma/schema-completo.sql
> ```
>
> Para uma alteração incremental em banco já povoado, troque `--from-empty` por
> `--from-migrations prisma/migrations` e aplique só o trecho novo.

## 2. Vercel

1. Importe o repositório em [vercel.com/new](https://vercel.com/new). O Next.js
   é detectado sozinho; não é preciso mudar comando de build.
2. Em **Settings → Environment Variables**, adicione:

   | Variável | Valor |
   | --- | --- |
   | `DATABASE_URL` | a URL `libsql://...` do Turso |
   | `DATABASE_AUTH_TOKEN` | o token do Turso |

   > **Cole o valor sem as aspas.** No `.env` escrevemos
   > `DATABASE_URL="libsql://..."`, e o dotenv descarta as aspas ao ler. Copiar
   > a linha inteira para o painel faz as aspas virarem parte do valor, e aí o
   > build passa mas toda requisição responde `500`. Nos logs aparece
   > `URL_INVALID: The URL '"libsql://..."' is not in a valid format`; com a
   > URL certa e o token entre aspas, um `SERVER_ERROR ... HTTP status 400`.
   > `lib/prisma.ts` remove aspas nas pontas para tolerar o deslize, mas o
   > painel deve guardar o valor limpo.

3. Faça o deploy. A cada push na `main` a Vercel republica sozinha.

O `postinstall` roda `prisma generate`, porque o cliente gerado não é
versionado.

## 3. Áudio (opcional) — Vercel Blob

Sem este passo o app funciona: transcreve, guarda o texto, os segmentos, os
falantes e a forma de onda. O que falta é reproduzir o áudio original junto da
transcrição.

1. No painel da Vercel, crie um store em **Storage → Blob**.
2. Conecte-o ao projeto. A variável `BLOB_READ_WRITE_TOKEN` é adicionada
   automaticamente.
3. Republique.

Com o token presente, `lib/storage.ts` passa a gravar no Blob e a rota de áudio
devolve um redirecionamento para o CDN, que já trata `Range` nativamente.

### Limite de tamanho

O corpo de uma requisição serverless na Vercel é limitado a 4,5 MB, e o áudio
sobe junto do resultado da transcrição. Por isso existe um teto de **4 MB**
(`MAX_AUDIO_BYTES`) para o arquivo guardado.

Passando disso, a transcrição é salva **sem** o áudio, em vez de falhar — a
transcrição é o trabalho caro, e perdê-la por causa do anexo seria pior. Para
aceitar arquivos maiores seria preciso subir direto do navegador para o Blob,
com `@vercel/blob/client`, sem passar pela função.

## O que verificar depois de publicar

- A página inicial abre e mostra o estado vazio.
- `/nova` mostra o indicador de hardware (WebGPU ou WASM).
- Uma transcrição curta completa e aparece na listagem.
- Exportar SRT baixa um arquivo com tempos válidos.
- Se configurou o Blob: o player toca e a forma de onda acompanha.

## Observação sobre o navegador de quem acessa

O modelo roda na máquina de quem abre a página, não no servidor. Quem entrar
pelo celular ou por um navegador sem WebGPU vai cair no modo WASM, bem mais
lento. Para uma demonstração, vale deixar o modelo `tiny` ou `base` selecionado
e avisar que o primeiro uso baixa os pesos.
