# Arquitetura

Documento de referência do funcionamento interno do TranskriptorSec. Para
instalação e visão geral, veja o [README](../README.md). Para os endpoints, veja
[API.md](./API.md).

## A ideia central

A decisão que define todo o resto: **o modelo de IA roda no navegador do
usuário, não no servidor.**

Isso inverte a divisão de trabalho de um app de transcrição comum. O servidor
não vê áudio, não tem GPU, não chama API externa e não guarda nenhum segredo.
Ele é só um CRUD sobre SQLite. Todo o processamento pesado acontece no cliente.

```mermaid
flowchart LR
    subgraph browser["Navegador do usuário"]
        direction TB
        UI["Interface (React)"]
        Decode["Decodificação<br/>Web Audio API"]
        Worker["Web Worker<br/>Whisper + pyannote"]
        UI -->|arquivo| Decode
        Decode -->|"PCM 16 kHz<br/>(transferido)"| Worker
        Worker -->|"texto + segmentos"| UI
    end

    subgraph server["Servidor Next.js"]
        direction TB
        API["Rotas REST"]
        DB[("SQLite")]
        Files[("data/uploads")]
        API --- DB
        API --- Files
    end

    UI -->|"POST resultado + áudio"| API
    API -->|"transcrições salvas"| UI

    HF["Hugging Face CDN"] -.->|"pesos do modelo<br/>(uma vez, fica em cache)"| Worker
```

O único tráfego para fora é o download dos pesos do modelo, e ele acontece uma
vez por modelo — depois o Cache Storage do navegador assume e a transcrição
funciona offline.

### O que isso custa

Nada é de graça. As contrapartidas dessa escolha:

| Ganho | Custo |
| --- | --- |
| Custo de operação zero | Download inicial de 45 MB a 800 MB |
| Áudio não sai da máquina | Qualidade depende do hardware de quem acessa |
| Publicável sem nenhuma chave | Sem WebGPU, modelos grandes ficam impraticáveis |
| Funciona offline após o primeiro uso | Aba fechada no meio = trabalho perdido |

## Fluxo completo de uma transcrição

```mermaid
sequenceDiagram
    participant U as Usuário
    participant P as TranscriberPanel
    participant W as Web Worker
    participant A as API
    participant D as SQLite

    U->>P: solta arquivos na dropzone
    Note over P: cada arquivo vira um job<br/>com as opções congeladas

    loop um job por vez
        P->>P: decodeAudioFile()<br/>PCM mono 16 kHz + picos
        P->>W: postMessage(transcribe, [audio.buffer])
        Note over P,W: buffer transferido, não copiado

        W->>W: carrega/reusa o modelo
        W-->>P: download (progresso dos pesos)
        W->>W: Whisper, chunks de 30 s
        W-->>P: partial (texto ao vivo)
        W-->>P: progress (tempo do chunk / duração)

        opt separação de falantes ligada
            W->>W: pyannote em janelas de 10 s
            W->>W: costura de identidades
            W-->>P: progress (janela / total)
        end

        W-->>P: done (texto, segmentos, falantes)
        P->>A: POST multipart (payload + áudio)
        A->>D: INSERT
        A-->>P: 201 registro criado
    end
```

### Por que a fila é sequencial

Dois modelos grandes em paralelo disputariam a mesma GPU e a mesma memória, e o
resultado seria mais lento do que processar um de cada vez — além do risco de
estourar a memória. A fila é uma cadeia de promessas (`queueRef`), então o
usuário pode soltar vinte arquivos de uma vez sem travar nada.

## Por que um Web Worker

Inferência de rede neural é trabalho de CPU/GPU que dura segundos ou minutos. Na
thread principal isso congelaria a interface inteira: nada de rolar a página,
clicar ou ver progresso.

O worker resolve isso, mas cria uma restrição: **a Web Audio API não existe
dentro de um Worker.** Por isso a decodificação fica na thread principal, e só o
PCM cru atravessa a fronteira:

```
Arquivo (mp3/wav/m4a/webm)
  │
  ├─ thread principal: AudioContext({ sampleRate: 16000 })
  │                    decodeAudioData() → downmix para mono
  │                    extractPeaks() → 180 valores de 0 a 100
  │
  └─ postMessage(audio, [audio.buffer])   ← transferência, custo zero
       │
       └─ worker: Whisper e pyannote
```

O `[audio.buffer]` no segundo argumento é o que transfere a posse do buffer em
vez de copiá-lo. Sem isso, um áudio de uma hora custaria uma cópia de ~230 MB.
Depois da transferência o buffer fica inacessível na thread principal — é por
isso que os picos da forma de onda são extraídos **antes**, e não depois.

## O pipeline de transcrição

O Whisper enxerga no máximo 30 segundos por vez. Para áudio mais longo, o
`transformers.js` fatia com sobreposição e remonta:

```
chunk_length_s: 30    janelas de 30 s
stride_length_s: 5    5 s de sobreposição, para não cortar palavra no meio
return_timestamps     devolve um timestamp por trecho, não só o texto corrido
```

O `WhisperTextStreamer` entrega os tokens conforme são gerados. Isso alimenta
duas coisas: o texto que aparece ao vivo no cartão da fila, e o `on_chunk_start`,
que é a única medida real de avanço que o Whisper oferece — usada para a barra
de progresso.

### Normalização dos segmentos

O Whisper às vezes devolve o tempo final de um trecho como `null` (tipicamente o
último), e com chunking pode devolver trechos levemente fora de ordem. Legenda
com tempo inválido quebra qualquer player.

`normalizeSegments()` em [`lib/exporters.ts`](../lib/exporters.ts) é a barreira
contra isso: descarta trechos vazios, estima o fim quando falta (pela contagem
de palavras, limitada pela duração do áudio), força os inícios em ordem crescente
e garante que nenhum trecho tenha duração zero ou negativa. É código coberto por
testes, porque um erro aqui só apareceria no arquivo `.srt` que o usuário baixou.

## Diarização: como funciona e onde falha

Esta é a parte mais delicada do projeto, e a mais honesta de documentar.

### O problema

O `pyannote-segmentation-3.0` foi treinado em janelas de 10 segundos e numera os
falantes **localmente**. O "falante 1" de uma janela não é necessariamente o
mesmo da janela seguinte — o modelo não tem memória entre janelas.

Além disso, ele devolve 7 classes por quadro, e nem toda classe é um falante:

| Classe | Significado | O que fazemos |
| --- | --- | --- |
| 0 | silêncio | descartada — sem isso o silêncio viraria um "Falante 1" |
| 1, 2, 3 | falantes locais | viram os falantes 0, 1, 2 |
| 4, 5, 6 | dois falantes ao mesmo tempo | atribuída ao primeiro do par |

A escolha nas classes de fala sobreposta é um compromisso: manter a continuidade
da conversa importa mais do que acertar quem falou por cima de quem.

### A costura

O áudio é percorrido em janelas de 10 s com 2 s de sobreposição. Para cada nova
janela, os falantes locais são casados com os globais já conhecidos comparando
**quanto tempo compartilham na região sobreposta**:

```mermaid
flowchart TB
    subgraph j1["Janela 1 (0-10 s)"]
        A1["local 1 → global 0"]
    end
    subgraph j2["Janela 2 (8-18 s)"]
        B1["local 2"]
        B2["local 1"]
    end

    A1 -.->|"2 s em comum<br/>na sobreposição"| B1
    B1 --> R1["global 0<br/>(mesma pessoa)"]
    B2 --> R2["global 1<br/>(pessoa nova)"]
```

O casamento é guloso: o par com maior sobreposição decide primeiro, e cada
falante global só pode ser reivindicado uma vez por janela — sem isso, duas
pessoas falando juntas na sobreposição colapsariam numa só.

A fronteira entre janelas fica na metade da sobreposição: antes dela vale o que
já foi decidido, depois vale a janela nova. É o que evita contar o mesmo trecho
duas vezes.

Por fim, `assignSpeakers()` dá a cada trecho transcrito o falante com quem ele
divide mais tempo, e renumera todos na ordem em que aparecem — para que
"Falante 1" seja sempre quem fala primeiro.

### Quanto isso acerta, medido

Não adianta opinar sobre um número desses. O repositório traz um harness que
mede contra gabarito conhecido:

```bash
npm run eval:audio            # baixa as vozes e monta os diálogos
npm run eval:diar             # mede
npm run eval:diar -- --varrer # testa outras janelas e sobreposições
```

Resultado com a configuração em uso (janela de 10 s, sobreposição de 2 s):

| Áudio | Pessoas | Detectadas | Acerto |
| --- | --- | --- | --- |
| `dialogo-jfk-ted` (26 s, 6 turnos) | 2 | 3 | **57,2%** |
| `dialogo-mlk-ted` (31 s, 8 turnos) | 2 | 5 | **33,9%** |

**O acaso, com duas pessoas, é 50%.** Ficar abaixo disso não é azar: significa
que o modelo partiu os falantes em identidades demais. O casamento entre
falantes previstos e reais é um-para-um, como no DER, então cada identidade
inventada vira tempo errado — que é exatamente o erro que interessa enxergar.

A varredura de sete combinações de janela e sobreposição não encontrou nenhuma
boa nos dois áudios: a melhor no primeiro (10 s / 8 s, 71,5%) cai para 37,2% no
segundo, e a melhor no segundo (15 s / 5 s, 45,5%) cai para 47,9% no primeiro.
**O problema não é ajuste de parâmetro.**

Como controle, áudio de uma pessoa só é classificado corretamente como um
falante — o pipeline funciona; o que não funciona é distinguir duas pessoas ao
longo do tempo.

#### Ressalvas do método

Os diálogos são montados alternando trechos de gravações diferentes, não são
conversas espontâneas. Isso importa em duas direções:

- **Torna o teste mais fácil** do que a realidade: cada pessoa vem sempre da
  mesma gravação, então tem características de canal constantes, e não há fala
  sobreposta nem interrupção.
- **Não cobre** acústica de sala compartilhada, microfone único, sobreposição e
  ruído de fundo — tudo isso deixaria o problema mais difícil.

Ou seja: 57% e 34% são um limite **otimista**. Uma conversa real tende a ser pior.

### Por que falha

A costura por sobreposição só propaga identidade entre janelas **vizinhas**. Se
alguém não fala nos 2 segundos de sobreposição entre duas janelas, não há como
casá-lo com nenhum falante já conhecido, e ele ganha um número novo. Foi
exatamente o que aconteceu: no primeiro diálogo, em 18,36 s, o modelo criou um
terceiro falante para uma pessoa que já tinha falado antes.

**Isto não é diarização de verdade.** Falta a etapa que os sistemas sérios têm:
extrair um *embedding* de voz de cada trecho e agrupar esses embeddings
globalmente, o que permite reconhecer a mesma pessoa depois de dez minutos
calada. Fechar a lacuna exigiria um segundo modelo (embeddings de voz) mais
clusterização — algo como o `wespeaker` que o pipeline completo do pyannote usa.

Enquanto isso não existe, a opção fica marcada como pouco confiável na interface,
e o número acima é o que ela vale.

## Modelo de dados

Uma tabela só. Os segmentos e a forma de onda são guardados como JSON em coluna
de texto: são sempre lidos e escritos inteiros junto com a transcrição, nunca
consultados individualmente, então normalizar não traria ganho.

```mermaid
erDiagram
    TRANSCRIPTION {
        string id PK "cuid"
        string title
        string notes "nullable"
        string fileName
        string mimeType
        int    fileSize "bytes"
        float  duration "segundos"
        string modelId "modelo Whisper usado"
        string language "idioma ou 'auto'"
        string device "webgpu ou wasm"
        string text "transcrição corrida"
        string segments "JSON: Segment[]"
        int    speakerCount
        string audioPath "nullable, relativo a data/uploads"
        string waveform "nullable, JSON: number[] de 0 a 100"
        date   createdAt
        date   updatedAt
    }
```

### Onde o áudio fica

`lib/storage.ts` escolhe o destino conforme o ambiente, e é o único lugar do
código que toca em arquivo:

| Backend | Quando | Onde guarda |
| --- | --- | --- |
| `local` | desenvolvimento | `data/uploads/<id>.<ext>`, **fora de `public/`** |
| `blob` | `BLOB_READ_WRITE_TOKEN` presente | Vercel Blob, com sufixo aleatório na URL |
| `none` | serverless sem Blob | não guarda — a transcrição continua valendo |

O `none` não é um erro: numa função serverless não existe disco que sobreviva à
requisição. Em vez de quebrar, o app salva a transcrição sem áudio e perde só a
reprodução. A forma de onda continua aparecendo, porque ela mora no banco.

No modo `local` o acesso passa pela rota `/api/transcriptions/:id/audio`, que
resolve o caminho e recusa qualquer nome que tente escapar da pasta de uploads.
No modo `blob` a rota devolve um **redirecionamento** para a URL do CDN: ele já
trata `Range` nativamente, e passar os bytes pela função só gastaria banda.

### Desserialização defensiva

`toRecord()` em [`lib/records.ts`](../lib/records.ts) nunca deixa um JSON
corrompido derrubar a página: segmentos inválidos são filtrados um a um, e sem
segmentos a transcrição ainda mostra o texto corrido. A forma de onda ausente
cai num traçado neutro no player.

## A rota de áudio

Parece um detalhe, mas sem responder `206 Partial Content` o elemento `<audio>`
do Chrome **não consegue nem ler a duração do arquivo**, e arrastar a barra de
progresso não funciona.

| Requisição | Resposta |
| --- | --- |
| sem `Range` | `200` + stream pull-based de 256 KB por vez |
| `Range: bytes=0-` | `206`, no máximo 4 MB, com `Content-Range` |
| `Range: bytes=-500` | `206` com os últimos 500 bytes |
| `Range: bytes=abc` | `416` + `Content-Range: bytes */<tamanho>` |

Responder menos do que o cliente pediu é válido em HTTP: ele pede a continuação
no próximo `Range`. É o que garante que um áudio de uma hora nunca precise caber
inteiro na memória do servidor.

## A forma de onda

Extraída durante a transcrição, pelo motivo já explicado: o PCM só existe
naquele instante. São 180 picos por arquivo — algumas centenas de bytes — usando
o **máximo** de cada intervalo, e não a média.

A diferença importa: a média achata a fala num traço quase reto, enquanto o pico
preserva a silhueta que faz a onda ser reconhecível. Os valores são normalizados
pelo pico mais alto do arquivo, para que áudio gravado baixo não vire uma linha
plana.

No player, a camada tocada é feita com um `clipPath` de SVG cuja largura
acompanha o tempo atual. Isso evita medir o DOM e evita redesenhar 180 elementos
a cada `timeupdate`.

## Organização do código

```
app/
  page.tsx                      lista (Server Component, lê o Prisma direto)
  nova/page.tsx                 upload e fila
  transcricoes/[id]/page.tsx    detalhe
  api/transcriptions/           rotas REST

components/
  TranscriberPanel.tsx          fila em lote e diálogo com o worker
  TranscriptDetail.tsx          transcrição sincronizada, edição, exportação
  AudioPlayer.tsx               player com forma de onda e faixa de falantes
  WaveformStrip.tsx             forma de onda estática da listagem

lib/
  exporters.ts     SRT, VTT e texto — funções puras, testadas
  diarization.ts   costura de janelas e atribuição de falantes — testado
  audio.ts         decodificação e extração de picos — testado
  time.ts          formatação de tempo e tamanho — testado
  models.ts        catálogo de modelos, idiomas e precisão por dispositivo
  speakers.ts      cores dos falantes
  storage.ts       leitura e escrita dos áudios, com proteção de caminho
  records.ts       desserialização defensiva
  prisma.ts        cliente único, com cache global em desenvolvimento

workers/
  transcriber.worker.ts    Whisper + pyannote fora da thread principal
```

### O que é testado, e por quê

Os testes cobrem as funções puras onde um erro seria silencioso ou só apareceria
tarde: exportadores de legenda, costura de diarização, extração de picos e
formatação de tempo. São 36 testes rodando no test runner nativo do Node, sem
dependência extra.

Fora deles, `eval/` mede a qualidade da separação de falantes contra gabarito
conhecido (veja [Quanto isso acerta](#quanto-isso-acerta-medido)). Não é um teste
que passa ou falha: é uma medição, porque a pergunta ali não é "funciona?" e sim
"acerta quanto?".

O que **não** é testado automaticamente: a interface e a qualidade da
transcrição. A primeira exigiria um runner de browser; a segunda, um conjunto de
áudios com transcrição de referência.

## Como estender

**Adicionar um formato de exportação.** Escreva a função pura em
`lib/exporters.ts` e registre em `EXPORT_FORMATS`. A interface monta os botões a
partir desse objeto — não há nada a mudar no componente.

**Adicionar um modelo.** Acrescente a entrada em `MODELS` (`lib/models.ts`). Só
precisa ser um repositório do Hugging Face com export ONNX compatível com o
`transformers.js`.

**Trocar a transcrição por uma API na nuvem.** O worker é a única parte que sabe
como o texto é produzido. Substituir `runTranscription()` por uma chamada HTTP
mantém intactos o contrato de mensagens, a fila, os exportadores e o CRUD.

**Publicar em serverless.** Já funciona. O adapter libSQL atende tanto o arquivo
local (`file:`) quanto o Turso (`libsql:`), então o schema é o mesmo nos dois
ambientes, e `lib/storage.ts` troca de backend sozinho conforme as variáveis
presentes. Basta configurar:

| Variável | Para quê |
| --- | --- |
| `DATABASE_URL` | `libsql://...` do Turso |
| `DATABASE_AUTH_TOKEN` | token do Turso |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob, para guardar o áudio (opcional) |

Sem as duas primeiras o app cai no SQLite local; sem a terceira, roda sem
guardar áudio. O passo a passo está em [DEPLOY.md](./DEPLOY.md).

Uma ressalva: a CLI do Prisma **não reconhece o esquema `libsql://`** (responde
`P1013`), então `prisma migrate deploy` não funciona contra o Turso. As
migrações continuam normais no banco local, e no Turso o schema é aplicado como
SQL — `prisma/schema-completo.sql`, gerado por `prisma migrate diff`.
