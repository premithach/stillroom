# Stillroom

Stillroom is a local meeting intelligence app. Upload or paste a timestamped transcript, ask what was discussed or decided, and open a citation to inspect the exact speaker turn. Stillroom uses extractive question answering, and the core app runs without API keys or external services.

## Key features

- Import UTF-8 text transcripts, edit them before saving, and reopen saved meetings from the local library.
- Ask about discussions, decisions, commitments, or risks. Answers quote ranked transcript passages and link to their timestamps.
- Download a saved transcript as a reusable text file.
- Optionally transcribe WAV recordings on the server with Whisper and correct the resulting text and speaker labels before saving.

## Screenshots

**Meeting workspace with the demo transcript**

![Meeting library, suggested questions, and transcript panel](workspace.jpg)

**A decision answer with its source turn highlighted**

![Decision excerpts with clickable timestamps and the cited speaker turn highlighted](cited-answer.jpg)

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Plain HTML, CSS, and JavaScript |
| API | Node.js 24+ and the built-in HTTP module |
| Persistence | SQLite via `node:sqlite` |
| Retrieval | In-process lexical ranking and category rules |
| Optional speech-to-text | whisper.cpp CLI with a local model |
| Tests and packaging | Node test runner and Docker |

## Quick start

Use Node.js 24 or newer and a GitHub account with access to the private repository. The app has zero npm dependencies.

```sh
git clone --branch feature/stillroom-meeting-intelligence https://github.com/premithach/stillroom.git
cd stillroom
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and select **Q3 Product Kickoff**. For your own meeting, choose **Upload transcript** and paste text or select a UTF-8 `.txt` file up to 200 KB. Use one speaker turn per line.

```text
[00:12] Maya: We agreed to pilot the checklist.
[00:40] Priya: I'll recruit five pilot teams by Monday.
```

Try these questions with the included meeting:

- What decisions were made?
- What are the action items?
- What are the risks?
- What is the median time to invite a teammate?

SQLite stores meetings under `data/` by default. Set `DATA_DIR` to use another directory or `PORT` to change the default port. Chat history is held in browser memory and clears on reload.

### Docker

```sh
docker build -t stillroom .
docker run --rm -p 127.0.0.1:3000:3000 -v stillroom-data:/app/data stillroom
```

The container runs as an unprivileged user and checks database readiness. The volume preserves transcripts across container replacement. The supplied image supports text workflows. Audio in a container requires adding a compatible Whisper binary and mounting a model.

### Optional audio setup

Install the CPU build of [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases) and download [the English tiny model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-tiny.en.bin). Keep the executable with its accompanying libraries and point the app to your local paths. For example, in PowerShell:

```powershell
$env:WHISPER_BIN = 'C:\tools\whisper\whisper-cli.exe'
$env:WHISPER_MODEL = 'C:\tools\whisper\ggml-tiny.en.bin'
npm start
```

Choose **Upload transcript → Transcribe audio** and select a 16-bit PCM WAV up to 32 MB. The generated text uses a generic speaker label. Review the text and add speaker names before saving. For other languages, use a multilingual model and set `WHISPER_LANGUAGE` to the language code.

## Architecture

```text
Browser  <-->  Node HTTP API  <-->  SQLite meeting store
                     |
                     +--> Parse turns and rank excerpts
                     |
                     +--> Optional Whisper CLI --> Editable transcript
```

| Module | Responsibility |
| --- | --- |
| `public/` | Meeting library, transcript editor, chat, and citation navigation |
| `server.mjs` | HTTP routing, validation, health checks, and request logging |
| `meeting-store.mjs` | SQLite schema, prepared statements, and meeting persistence |
| `engine.mjs` | Transcript parsing and question-to-turn ranking |
| `transcription.mjs` | Whisper subprocess, temporary files, and subtitle conversion |

Ingestion parses the transcript and stores its turns in one SQLite insert. Each question loads the selected meeting and returns verbatim passages. Opening a citation focuses its original turn in the transcript panel.

## Retrieval and technical decisions

Stillroom implements the assignment’s retrieval-based alternative to generative RAG. It uses extractive QA with lexical retrieval. Whisper handles speech recognition only.

I would keep lexical retrieval and extractive QA for the first release. My priorities are grounding answers in the selected meeting, keeping the system easy to maintain, and avoiding external API costs. The clickable timestamps make that choice visible in the demo. A reviewer can open each returned excerpt and verify who said it. I accept weaker recall on paraphrases and questions that require reasoning across several turns for this first release.

| Decision | Rationale and trade-off |
| --- | --- |
| **Speaker-turn chunks** | Each chunk keeps its speaker, start timestamp, and stable turn ID. This makes attribution precise. Questions whose evidence spans turns and unusually long turns are harder to handle. |
| **Lexical ranking** | Normalize and lightly stem terms, drop common question words, and give rare matching terms more weight within the meeting. Broad requests use phrase rules for categories such as decisions and commitments. This is deterministic and adequate for small meetings, with limited paraphrase recall. SQLite full-text search is a candidate when indexing is useful. |
| **Extractive answers** | Return up to five exact passages, or six for an overview. A hosted or local generative LLM could synthesize evidence across turns. That would introduce latency, operating cost or model setup, and a need to validate grounding. This implementation selects no answer-generation LLM. |
| **Embeddings and storage** | SQLite is the meeting store. No embedding model or vector database is selected. A hosted embedding API would simplify inference while introducing an external data boundary and cost. A local sentence encoder would keep data on the host at the cost of model setup and compute. Either could pair with PostgreSQL and pgvector for hybrid retrieval if an evaluation shows better recall. |
| **Orchestration and context** | Direct Node functions handle parsing, retrieval, and formatting. A framework would add another dependency for a short, fixed pipeline. Each question uses only its selected transcript and is evaluated independently of chat history. The QA path has no model prompt. If generation is added, keep instructions separate from transcript excerpts, bound the context, require source IDs, and fall back to excerpts when citations cannot be validated. |

## Validation, privacy, and observability

- **Validation and answer quality.** The API validates input shape, timestamps, and request sizes. A zero-match query gets an explicit no-match response. Partial lexical matches can still be irrelevant. Transcript text is rendered as text, and citations resolve to the quoted turns.
- **Local data handling.** The server binds to loopback by default. SQLite uses parameterized statements. Whisper runs locally, with one job at a time and a four-minute inference timeout. Audio is written to temporary files and cleaned up after inference. The app has no user authentication, tenant isolation, or transcript deletion workflow.
- **Service checks and logs.** `GET /api/health` tests database readiness. `GET /api/features` reports whether audio is configured. JSON request logs include a request ID, operation, status, duration, and source count for answers. Correlate the response’s `X-Request-Id` with the logs. Questions and transcript text are excluded.

## Testing and engineering standards

Run `npm test` from the repository root. All nine tests passed in the final verification run. They cover transcript parsing, retrieval ranking, no-match behavior, subtitle conversion, and the HTTP workflow through ingest, citation, export, and restart persistence. The suite also checks expected API errors and that logs exclude transcript and question text. Tests run without Whisper.

Manual checks verified selecting `demo.txt` in Chrome’s file picker, importing it into the editor, and saving the nine-turn transcript. Earlier checks verified pasted transcripts and citation navigation in the browser and transcribed a real WAV through the API. Docker build and execution remain unverified. The local scope favors a small dependency surface, module separation, and repeatable checks. CI, load testing, and security testing for multi-user operation are deferred.

## Proposed production deployment on AWS

This is a deployment proposal for a shared service.

1. **Serve the app.** Build and scan an image in CI, publish to Amazon ECR, and run stateless API tasks on ECS Fargate behind an HTTPS Application Load Balancer.
2. **Separate storage and compute.** Store uploads in encrypted S3 with lifecycle policies. Move normalized turns and ownership metadata to RDS PostgreSQL. Queue audio jobs in SQS and have separate workers report progress, retry transient failures, and route exhausted jobs to a dead-letter queue. Scale the API and workers independently using traffic and queue depth.
3. **Isolate tenants and monitor operations.** Add authenticated access, tenant checks on every read and write, quotas, and retention and deletion workflows. Use least-privilege IAM, configure backups and restore tests, and send logs and metrics to CloudWatch. Alert on latency, error rates, empty retrievals, and a growing transcription backlog.

## Limitations and next steps

With another day, I would compare the existing lexical ranker with hybrid retrieval that combines lexical search and semantic embeddings. I would label the expected speaker turns for questions across several transcripts, including paraphrases, questions that need evidence from multiple turns, and questions with no answer. I would compare how often each system retrieves the expected turns within the result limit, how relevant its citations are, how accurately it handles unanswerable questions, and what it costs in response latency.

Other improvements worth evaluating include:

- For audio, evaluate transcription errors separately from speaker attribution. Automatic speaker identification and live microphone capture are future improvements.
- Add durable chat if users need to resume conversations after reloading.

## AI-assisted development

An AI coding assistant generated parts of the implementation and tests and supported technical exploration, debugging, refactoring, and documentation. The workflow used synthetic meeting data and checked behavior with automated tests, a local browser preview, and a real-audio API check. A repeatable approach for future changes is to define an observable acceptance check, keep the patch focused, inspect the diff, and verify the result against code and tests. Use synthetic inputs for debugging and keep private recordings out of AI prompts.
