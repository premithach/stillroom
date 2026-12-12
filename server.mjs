import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { answerQuestion, parseTranscript } from './engine.mjs';
import { openMeetingStore } from './meeting-store.mjs';
import { isWav, maxAudioBytes, transcribeAudio } from './transcription.mjs';

const speech = {
  executable: process.env.WHISPER_BIN || 'whisper-cli',
  model: process.env.WHISPER_MODEL,
  language: process.env.WHISPER_LANGUAGE || 'en',
};
let transcribing = false;

const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
const meetings = openMeetingStore(dataDir);

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
].map(([url, [filename, type]]) => [url, [readFileSync(new URL('./public/' + filename, import.meta.url)), type]]));
function log(event, fields, level = 'info') {
  const entry = { timestamp: new Date().toISOString(), level, event, ...fields };
  (level === 'error' ? console.error : console.log)(JSON.stringify(entry));
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(request, limit) {
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new RequestError(413, 'The file or request exceeds the size limit.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw new RequestError(413, 'The file or request exceeds the size limit.');
  return Buffer.concat(chunks);
}

async function readJson(request) {
  if (!/^application\/json(?:;|$)/iu.test(request.headers['content-type'] ?? '')) throw new RequestError(415, 'Send JSON.');
  const body = await readBody(request, 300_000);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) ?? {};
  } catch {
    throw new RequestError(400, 'Send valid UTF-8 JSON.');
  }
}

function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}

const server = createServer(async (request, response) => {
  const start = performance.now();
  const requestId = randomUUID();
  let operation = 'not_found';
  let sourceCount;
  const report = outcome => log('http_request', {
    requestId, method: request.method, operation, outcome,
    status: response.headersSent ? response.statusCode : null,
    durationMs: Math.round(performance.now() - start), sourceCount,
  });
  response.once('finish', () => report('completed'));
  response.once('close', () => {
    if (!response.writableFinished) report('disconnected');
  });
  response.setHeader('X-Request-Id', requestId);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  try {
    const target = URL.parse(request.url, 'http://localhost');
    if (!target) throw new RequestError(400, 'Invalid request URL.');
    const path = target.pathname;
    const route = path.split('/').filter(Boolean);
    if (request.method === 'GET' && files.has(path)) {
      operation = 'static';
      const [body, type] = files.get(path);
      response.writeHead(200, { 'content-type': type + '; charset=utf-8' });
      response.end(body);
    } else if (request.method === 'GET' && path === '/api/health') {
      operation = 'health';
      try { meetings.check(); }
      catch (error) {
        log('readiness_error', { requestId, code: error.code ?? error.name }, 'error');
        return json(response, 503, { status: 'unavailable' });
      }
      json(response, 200, { status: 'ok' });
    } else if (request.method === 'GET' && path === '/api/features') {
      operation = 'features';
      json(response, 200, { audioEnabled: Boolean(speech.model), maxAudioBytes });
    } else if (request.method === 'POST' && path === '/api/transcribe') {
      operation = 'transcribe';
      if (!speech.model) throw new RequestError(503, 'Configure WHISPER_MODEL and WHISPER_BIN to transcribe audio.');
      if (transcribing) throw new RequestError(429, 'Another recording is being transcribed. Try again shortly.');
      if (request.headers['content-type'] !== 'audio/wav') throw new RequestError(415, 'Send a WAV recording.');
      transcribing = true;
      try {
        const audio = await readBody(request, maxAudioBytes);
        if (!isWav(audio)) throw new RequestError(422, 'Choose a valid WAV recording.');
        let transcript;
        try { transcript = await transcribeAudio(audio, speech); }
        catch (error) {
          log('transcription_error', { requestId, code: error.code ?? error.name }, 'error');
          throw new RequestError(502, 'Transcription failed. Check the Whisper setup and try a 16-bit PCM WAV.');
        }
        if (!transcript) throw new RequestError(422, 'No speech was transcribed.');
        json(response, 200, { transcript });
      } finally {
        transcribing = false;
      }
    } else if (request.method === 'GET' && path === '/api/meetings') {
      operation = 'list_meetings';
      json(response, 200, meetings.list());
    } else if (request.method === 'POST' && path === '/api/meetings') {
      operation = 'create_meeting';
      const { title, transcript } = await readJson(request);
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 100 || typeof transcript !== 'string') {
        throw new RequestError(400, 'Provide a title up to 100 characters and a transcript.');
      }
      let turns;
      try { turns = parseTranscript(transcript); }
      catch (error) { throw new RequestError(422, error.message); }
      json(response, 201, meetings.create(title.trim(), turns));
    } else if (route[0] === 'api' && route[1] === 'meetings' && route[2] &&
      ((request.method === 'GET' && (route.length === 3 || (route.length === 4 && route[3] === 'transcript.txt'))) ||
       (request.method === 'POST' && route.length === 4 && route[3] === 'ask'))) {
      operation = request.method === 'POST' ? 'ask' : route[3] ? 'export_transcript' : 'get_meeting';
      const meeting = meetings.get(route[2]);
      if (!meeting) throw new RequestError(404, 'Meeting not found.');
      if (request.method === 'GET' && route[3] === 'transcript.txt') {
        const transcript = meeting.turns.map(({ timestamp, speaker, body }) => '[' + timestamp + '] ' + speaker + ': ' + body).join('\n');
        response.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': 'attachment; filename="transcript.txt"',
          'cache-control': 'no-store',
        });
        response.end(transcript + '\n');
      } else if (request.method === 'GET') json(response, 200, meeting);
      else {
        const { question } = await readJson(request);
        if (typeof question !== 'string' || !question.trim() || question.length > 500) throw new RequestError(400, 'Enter a question up to 500 characters.');
        const answer = answerQuestion(question.trim(), meeting.turns);
        sourceCount = answer.sources.length;
        json(response, 200, answer);
      }
    } else throw new RequestError(404, 'Page not found.');
  } catch (error) {
    if (response.destroyed) return;
    const expected = error instanceof RequestError;
    if (!expected) log('request_error', { requestId, operation, code: error.code ?? error.name }, 'error');
    json(response, expected ? error.status : 500, { error: expected ? error.message : 'Something went wrong.' });
  }
});

server.listen(Number(process.env.PORT ?? 3000), process.env.HOST || '127.0.0.1', () => {
  const address = server.address();
  log('server_started', { host: address.address, port: address.port, audioEnabled: Boolean(speech.model) });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    log('server_stopping', { signal });
    server.close(() => meetings.close());
  });
}
