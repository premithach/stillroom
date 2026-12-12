import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTranscript } from './engine.mjs';
import { isWav, subtitleTranscript } from './transcription.mjs';

test('converts Whisper subtitles into editable timestamped turns', () => {
  const subtitles = [
    '1', '00:00:03,280 --> 00:00:04,300', 'We agreed', 'to pilot.',
    '', '2', '01:04:30,005 --> 01:04:34,010', 'I’ll send the notes.', '',
  ].join('\r\n');
  assert.deepEqual(parseTranscript(subtitleTranscript(subtitles)), [
    { id: 1, timestamp: '00:00:03', speaker: 'Speaker', body: 'We agreed to pilot.' },
    { id: 2, timestamp: '01:04:30', speaker: 'Speaker', body: 'I’ll send the notes.' },
  ]);
});

test('drops blank audio and malformed subtitles', () => {
  assert.equal(subtitleTranscript('1\n00:00:00,000 --> 00:00:05,000\n[BLANK_AUDIO]\n\nunusable'), '');
});

test('rejects truncated and non-WAV uploads', () => {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.write('WAVE', 8);
  assert.equal(isWav(header), true);
  assert.equal(isWav(header.subarray(0, 12)), false);
  assert.equal(isWav(Buffer.alloc(44)), false);
});
