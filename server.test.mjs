import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));

async function startServer(directory) {
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: directory, WHISPER_MODEL: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const logs = [];
  const exited = once(child, 'exit');
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => logs.push(JSON.parse(line)));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  };
  try {
    const first = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(5000) }),
      exited.then(() => { throw new Error('Stillroom exited before startup.'); }),
    ]);
    const { port } = JSON.parse(first[0]);
    const request = (path, options) => fetch('http://127.0.0.1:' + port + path, {
      ...options,
      signal: AbortSignal.timeout(5000),
    });
    const post = (path, data) => request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return { request, post, logs, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

test('ingest, retrieve, cite, export and persist a meeting through the HTTP API', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stillroom-test-'));
  let app;
  t.after(async () => {
    await app?.stop();
    await rm(directory, { recursive: true, force: true });
  });
  app = await startServer(directory);
  const health = await app.request('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const transcript = '[00:15] Maya: We agreed to deploy the private pilot on Friday.';
  const created = await app.post('/api/meetings', { title: 'Private test meeting', transcript });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const listed = await (await app.request('/api/meetings')).json();
  assert.ok(listed.some(meeting => meeting.id === id));

  const response = await app.post('/api/meetings/' + id + '/ask', { question: 'What decisions were made?' });
  const requestId = response.headers.get('x-request-id');
  const answer = await response.json();
  assert.equal(answer.sources[0].timestamp, '00:15');
  assert.equal(answer.sources[0].speaker, 'Maya');
  const unrelated = await app.post('/api/meetings/' + id + '/ask', { question: 'Submarine pricing?' });
  assert.deepEqual((await unrelated.json()).sources, []);

  const exported = await app.request('/api/meetings/' + id + '/transcript.txt');
  assert.match(exported.headers.get('content-disposition'), /^attachment/u);
  assert.equal(await exported.text(), transcript + '\n');
  assert.equal((await app.request('/api/meetings/missing')).status, 404);
  assert.equal((await app.post('/api/meetings', { title: 'Invalid', transcript: 'missing timestamp' })).status, 422);
  assert.equal((await app.request('/api/transcribe', { method: 'POST' })).status, 503);

  await app.stop();
  const event = app.logs.find(log => log.requestId === requestId);
  assert.equal(event.operation, 'ask');
  assert.equal(event.sourceCount, 1);
  assert.ok(app.logs.some(log => log.operation === 'ask' && log.sourceCount === 0));
  assert.doesNotMatch(JSON.stringify(app.logs), /private pilot|private test meeting|decisions were made|submarine pricing/iu);

  app = undefined;
  app = await startServer(directory);
  const restored = await (await app.request('/api/meetings/' + id)).json();
  assert.equal(restored.title, 'Private test meeting');
  assert.deepEqual(restored.turns, answer.sources);
});
