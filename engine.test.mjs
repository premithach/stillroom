import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseTranscript, answerQuestion } from './engine.mjs';

const turns = parseTranscript(readFileSync(new URL('./demo.txt', import.meta.url), 'utf8'));

test('supports BOM, CRLF, and bracketed or bare timestamps', () => {
  assert.deepEqual(parseTranscript('\uFEFF[1:22] Max: Hello\r\n1:23 Jo: Hi').map(turn => turn.timestamp), ['1:22', '1:23']);
});

test('rejects invalid and empty transcripts', () => {
  for (const input of [' ', '[00:99] Maya: Bad timestamp', 'Maya: Missing timestamp']) {
    assert.throws(() => parseTranscript(input));
  }
});

test('identifies authored commitments, decisions and rollout risks', () => {
  const samples = [
    ['What are the action items?', [5, 6, 7]],
    ['What decisions were made?', [3, 4]],
    ['What are the risks?', [8]],
  ];
  for (const [question, ids] of samples) {
    assert.deepEqual(answerQuestion(question, turns).sources, ids.map(id => turns[id - 1]));
  }
});

test('ranks direct evidence ahead of partial lexical matches', () => {
  assert.equal(answerQuestion('What is the median time to invite a teammate?', turns).sources[0].id, 2);
});

test('reports no evidence for unrelated questions', () => {
  const answer = answerQuestion('How much does a submarine cost?', turns);
  assert.equal(answer.heading, 'No matching evidence');
  assert.deepEqual(answer.sources, []);
});
