# Referência da API

Rotas REST do TranskriptorSec. Todas ficam sob `/api/transcriptions` e rodam no
runtime Node do Next.

Não há autenticação: o projeto é feito para rodar localmente, na máquina do
próprio usuário. Antes de expor isso numa rede, leia
[Segurança](#segurança-e-limites) no fim deste documento.

## Convenções

- Respostas de sucesso são JSON, exceto o áudio (binário) e o `DELETE` (vazio).
- Erros seguem o formato `{ "error": "mensagem em português" }`.
- Tempos são sempre em **segundos** (número decimal), nunca em milissegundos.
- Tamanhos são em **bytes**.

### Tipos

```ts
type Segment = {
  start: number;          // segundos desde o início do áudio
  end: number;            // sempre maior que start
  text: string;
  speaker: number | null; // índice do falante; null sem diarização
};

type TranscriptionRecord = {
  id: string;             // cuid
  title: string;
  notes: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  modelId: string;        // ex.: "onnx-community/whisper-base"
  language: string;       // nome em inglês minúsculo, ou "auto"
  device: "webgpu" | "wasm";
  text: string;
  segments: Segment[];
  speakerCount: number;
  audioPath: string | null; // null quando o áudio não foi guardado
  waveform: number[];       // picos de 0 a 100; vazio se não houver
  createdAt: string;        // ISO 8601
  updatedAt: string;        // ISO 8601
};
```

---

## `GET /api/transcriptions`

Lista todas as transcrições, da mais recente para a mais antiga.

**Resposta `200`** — `TranscriptionRecord[]`

```bash
curl http://localhost:3000/api/transcriptions
```

---

## `POST /api/transcriptions`

Cria uma transcrição. É a única rota que usa `multipart/form-data`, porque o
áudio viaja junto do resultado.

### Campos do formulário

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `payload` | string (JSON) | sim | Os dados da transcrição, descritos abaixo |
| `audio` | File | não | O arquivo original. Sem ele a transcrição é salva mesmo assim, só não dá para reproduzir depois |

### Conteúdo de `payload`

| Campo | Tipo | Obrigatório | Padrão |
| --- | --- | --- | --- |
| `title` | string não vazia | sim | — |
| `fileName` | string não vazia | sim | — |
| `fileSize` | number ≥ 0 | sim | — |
| `duration` | number ≥ 0 | sim | — |
| `modelId` | string não vazia | sim | — |
| `mimeType` | string | não | `"application/octet-stream"` |
| `language` | string | não | `"auto"` |
| `device` | `"webgpu"` \| `"wasm"` | não | `"wasm"` (qualquer valor diferente de `webgpu` vira `wasm`) |
| `text` | string | não | `""` |
| `segments` | `Segment[]` | não | `[]` |
| `speakerCount` | number | não | `0` |
| `waveform` | `number[]` | não | `[]` |

Strings são recortadas nos limites da coluna (`title` em 200 caracteres,
`fileName` em 255, `modelId` em 120, `language` em 40). Em `waveform`, valores
não numéricos são descartados e o resto é arredondado e limitado a 0–100.

**Resposta `201`** — o `TranscriptionRecord` criado.

**Resposta `400`** — campo obrigatório ausente, `payload` que não é JSON válido,
ou corpo que não é multipart.

> Se a transcrição for gravada mas o arquivo de áudio falhar ao ser salvo, a
> resposta ainda é `201`, com `audioPath: null`. Perder o áudio é preferível a
> perder o trabalho de transcrição inteiro.

```bash
curl -X POST http://localhost:3000/api/transcriptions \
  -F 'payload={"title":"Reunião","fileName":"reuniao.wav","fileSize":32044,"duration":11,"modelId":"onnx-community/whisper-base","language":"portuguese","device":"webgpu","text":"Bom dia.","segments":[{"start":0,"end":1.5,"text":"Bom dia.","speaker":0}],"speakerCount":1}' \
  -F 'audio=@reuniao.wav'
```

---

## `GET /api/transcriptions/:id`

**Resposta `200`** — o `TranscriptionRecord`.

**Resposta `404`** — `{ "error": "Transcricao nao encontrada." }`

---

## `PATCH /api/transcriptions/:id`

Atualização parcial, com corpo JSON. Só os campos presentes são alterados.

| Campo | Tipo | Observação |
| --- | --- | --- |
| `title` | string | Não pode ficar vazia ou só com espaços |
| `notes` | string \| null | String vazia vira `null` |
| `text` | string | — |
| `segments` | `Segment[]` | Substitui a lista inteira |

**Resposta `200`** — o registro atualizado.

**Resposta `400`** — título vazio, `segments` que não é lista, corpo que não é
JSON, ou nenhum campo reconhecido no corpo.

**Resposta `404`** — id inexistente.

```bash
curl -X PATCH http://localhost:3000/api/transcriptions/<id> \
  -H 'Content-Type: application/json' \
  -d '{"title":"Reunião de diretoria","notes":"conferir os números"}'
```

---

## `DELETE /api/transcriptions/:id`

Remove o registro **e** o arquivo de áudio guardado. Se o arquivo já tiver sido
apagado à mão, a exclusão do registro acontece do mesmo jeito.

**Resposta `204`** — sem corpo.

**Resposta `404`** — id inexistente.

---

## `GET /api/transcriptions/:id/audio`

Serve o áudio original. Suporta `Range`, o que é o que permite ao elemento
`<audio>` ler a duração do arquivo e ao usuário arrastar a barra de progresso.

| Requisição | Resposta | Corpo |
| --- | --- | --- |
| sem cabeçalho `Range` | `200` | arquivo inteiro, em stream de 256 KB por vez |
| `Range: bytes=0-` | `206` | do início até no máximo 4 MB |
| `Range: bytes=100-199` | `206` | exatamente esse intervalo |
| `Range: bytes=-500` | `206` | os últimos 500 bytes |
| `Range` malformado | `416` | vazio, com `Content-Range: bytes */<tamanho>` |
| sem áudio guardado | `404` | `{ "error": "Audio nao disponivel." }` |

Cabeçalhos de resposta: `Content-Type` (deduzido da extensão), `Content-Length`,
`Accept-Ranges: bytes`, `Cache-Control: private, max-age=3600` e, nas respostas
parciais, `Content-Range`.

**Uma resposta pode conter menos bytes do que o cliente pediu.** É comportamento
válido de HTTP e proposital aqui: o teto de 4 MB por resposta faz o cliente pedir
a continuação em novas requisições, de modo que nenhum arquivo grande precise
caber inteiro na memória.

```bash
# metadados: os primeiros bytes bastam
curl -H 'Range: bytes=0-1023' -D - \
  http://localhost:3000/api/transcriptions/<id>/audio -o /dev/null
```

---

## Segurança e limites

O projeto assume execução local e **não implementa autenticação**. Qualquer um
que alcance a porta pode ler, alterar e excluir qualquer transcrição.

O que existe de proteção:

- **Travessia de caminho.** `audioPath` vem do banco, mas é sempre resolvido
  contra a pasta de uploads e recusado se o caminho final escapar dela
  (`lib/storage.ts`).
- **Áudios fora de `public/`.** Ficam em `data/uploads`, acessíveis só pela rota,
  nunca por URL direta.
- **Validação de entrada.** Todo campo do `payload` é checado por tipo e
  recortado no tamanho antes de chegar ao banco.

O que **não** existe, e seria necessário antes de expor na rede:

- Autenticação e autorização por usuário.
- Limite de tamanho de upload — hoje o arquivo é lido inteiro na memória ao
  salvar.
- Limite de requisições por origem.
- Verificação de que o arquivo enviado é mesmo áudio.
