# Stillroom

Stillroom is a local meeting intelligence workspace. Upload a timestamped transcript, ask about decisions, commitments, risks, or meeting details, and click an answer’s timestamp to inspect the original speaker turn.

## Quick start

Use Node.js 24 or later. The app uses Node’s bundled SQLite and has zero npm dependencies.

```sh
npm start
npm test
```

Open http://127.0.0.1:3000. Start with the included Q3 Product Kickoff, or upload `demo.txt` to try ingestion. PowerShell users can set `$env:PORT='3187'` before starting if port 3000 is occupied.

Use a UTF-8 `.txt` file under 200 KB, with one speaker turn per line.

```text
[00:12] Maya: We agreed to pilot the checklist.
[00:40] Priya: I’ll recruit five pilot teams by Monday.
```

For Docker:

```sh
docker build -t stillroom .
docker run --rm -p 127.0.0.1:3000:3000 -v stillroom-data:/app/data stillroom
```

The container runs as an unprivileged user and checks SQLite readiness through `GET /api/health`. The named volume retains the SQLite database across container replacement. Conversations are scoped to the selected meeting and kept in browser memory until reload.

## Audio transcription

Install the CPU build of [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases) and download the [English tiny model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-tiny.en.bin). Keep the executable alongside its shipped libraries. Set these values before starting the app. Example in PowerShell:

~~~powershell
$env:WHISPER_BIN = 'C:\tools\whisper\whisper-cli.exe'
$env:WHISPER_MODEL = 'C:\tools\whisper\ggml-tiny.en.bin'
npm start
~~~

Use **Upload transcript → Transcribe audio** and choose a 16-bit PCM WAV up to 32 MB. A mono 16 kHz recording is a good default. If needed, convert another format with FFmpeg:

~~~sh
ffmpeg -i recording.mp3 -ar 16000 -ac 1 -c:a pcm_s16le recording.wav
~~~

Whisper runs on the server machine and produces timestamped subtitle segments. Stillroom turns these into editable text with a generic speaker label. Review the transcription and add actual speaker names before saving. Automatic speaker identification and live microphone capture are outside the current implementation. For another language, use a multilingual Whisper model and set WHISPER_LANGUAGE to its language code.

Audio is held in a temporary directory during the job and removed afterward. One job can run at a time, with a four-minute inference timeout. The standard Docker image supports text ingestion. For audio in Docker, add a Linux Whisper build and provide a model mount and the same environment variables.

You can also paste or edit transcripts before saving. **Download .txt** in the transcript panel exports text in the same format for reuse.

## Architecture

```text
Browser  <-->  Node HTTP/JSON API  <-->  SQLite
                      |
           Transcript parser + retrieval
                      |
           Ranked verbatim speaker turns
```

`public/` contains the frontend. `server.mjs` owns HTTP, request validation and logging. `meeting-store.mjs` owns SQLite and its statements. `engine.mjs` parses and ranks turns independently of HTTP. `transcription.mjs` runs the optional Whisper subprocess. The upload endpoint stores normalized turns in one SQLite insert. The question endpoint retrieves turns from the requested meeting only.

## Tests and service checks

Run `npm test` with Node.js 24+. The unit tests cover parsing, ranking, unsupported questions and subtitle conversion. The integration test starts the actual HTTP server on an ephemeral port, uses a temporary SQLite database, and verifies ingest, citations, exact export, persistence after restart, and expected error responses. It also checks that logs include request IDs and retrieval counts while keeping transcript and question text private. The standard suite runs without an installed Whisper model.

`GET /api/health` returns HTTP 200 when SQLite can answer a database query, or 503 when that check fails. `GET /api/features` indicates whether audio transcription has been configured. Its flag checks configuration presence. An actual audio request verifies that the binary and model can run.

Logs are JSON lines on stdout and stderr. Match the client’s `X-Request-Id` response header to `requestId` in the logs. Use `status` and `durationMs` for error rates and latency, and `sourceCount: 0` on `ask` events to track questions without supporting passages. The app logs fixed operation names and leaves meeting IDs, questions and transcripts out of these records.

## Retrieval and technical decisions

- **Chunking.** Each speaker turn is a chunk with a stable ordinal, timestamp and speaker. This gives precise citations and preserves attribution. Cross-turn references and unusually long turns can be difficult to interpret.
- **Retrieval.** Normalize terms, discard common question words, and rank matching turns by inverse document frequency within the meeting. Broad category questions use explicit phrases associated with commitments, decisions or risks. The demo prompts exercise each category. Results are deterministic and capped at five excerpts, or six for a general overview. Lexical recall suffers with paraphrases and category patterns miss implicit commitments.
- **Model, embeddings and vector storage.** This draft uses extractive QA, one of the assignment’s similar retrieval mechanisms. It uses SQLite and direct Node functions, without an LLM, embedding model, vector database or orchestration framework. Considered SQLite FTS for indexed lexical search, embeddings with pgvector for semantic recall, and a hosted LLM for synthesis. Those add value when transcripts are longer or questions need multi-turn reasoning. Verbatim evidence keeps the first version inspectable, cheap to run and easy to reproduce.
- **Prompt and context.** The model-free system has no prompt to inject instructions into. Each question is evaluated independently against its selected transcript. If generation is added, pass only authorized top-ranked turns with stable source IDs, keep instructions separate from transcript data, require structured claims and source IDs, and fall back to excerpts on failed validation.
- **Guardrails and evaluation.** The server validates request shape and transcript format, bounds input and result sizes, and emits a no-match state for zero lexical evidence. A matched passage can still be irrelevant. Transcript text is rendered as text, and every citation points to the exact returned turn. Tests check grouping, verbatim grounding, unrelated queries and malformed input. A labeled benchmark should measure recall@k and no-answer accuracy before changing retrieval.
- **Observability.** The health endpoint checks database connectivity. Structured request logs record route family, duration and status while keeping transcripts and questions out of logs. Production monitoring should add upload failures, retrieval empty rate, question latency percentiles and tracing.
- **Engineering standards.** Same-origin frontend and API, parameterized SQL, small functions, typed HTTP errors and repeatable built-in tests. Node 24 simplifies setup at the cost of requiring a recent runtime. The demo omits authentication, transcript deletion, durable chat, automatic speaker identification and semantic search.

## Production on AWS

Deploy the container to ECS Fargate behind an HTTPS Application Load Balancer. Store original uploads in encrypted S3 and move normalized turns and access metadata to RDS PostgreSQL. Add tenant-scoped authorization at every retrieval and ingestion boundary, upload and query quotas, retention and deletion policies, backups, and recovery tests. Use SQS plus ingestion workers if files grow beyond synchronous parsing. Keep API instances stateless so replicas can scale independently.

Move speech inference to a background worker with its own CPU or GPU budget. Return a job ID immediately, track progress and retries, and use short-lived encrypted object storage for recordings. Evaluate transcription and speaker-attribution accuracy separately from retrieval.

Start with PostgreSQL full-text search and benchmark hybrid lexical/vector ranking against it using a small annotated corpus. Introduce pgvector only if it improves recall or downstream answer quality. Ship structured logs and alerts to CloudWatch, use OpenTelemetry for traces, and automate tests, image scanning and deployments in CI.

## AI-assisted development

Codex drafted the implementation, interface, and documentation. Verification included unit tests, an HTTP integration test, a browser pass for the transcript editor and citation navigation, and a real WAV transcription through the API. The browser file picker and Docker image build still need direct verification.

A repeatable workflow for future changes is to define an observable acceptance check, ask the coding assistant for a focused patch, inspect the diff, and run the smallest relevant test alongside the full suite. Use synthetic transcripts for development. Keep private recordings out of coding prompts and request logs, and verify any claimed behavior with a test or a reproducible manual check.

## Engineering reflection

The walkthrough starts with a question and ends at the speaker turn that supports the answer. That makes speaker-turn chunking and verbatim excerpts a fit for the first release. The trade-off is weaker recall for paraphrases and less help when a decision emerges across several turns.

SQLite and one Node process make the demo easy to start and let the test suite exercise persistence after restart. That setup fits the local workflow. For a shared service, the first changes would be tenant-scoped authorization and durable background transcription jobs, so slow recordings can be retried without tying up an HTTP request.

With more time, the first retrieval experiment would use labeled questions from different meeting styles, including paraphrases, revised decisions, and questions with no answer. Compare candidate approaches on citation recall and no-answer accuracy. Those results would inform whether to improve lexical matching, add semantic retrieval, or test synthesis.

### Author review before submission

- Which trade-off would you keep for the first release, and what did you observe that supports it?
- What would you change first if you had another day, and how would you measure the improvement?
- Which AI-assisted change did you personally review, revise, or reject, and what informed that decision?
