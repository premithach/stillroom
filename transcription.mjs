import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

export const maxAudioBytes = 32_000_000;
const run = promisify(execFile);

export function isWav(audio) {
  return audio.length >= 44 && audio.toString('ascii', 0, 4) === 'RIFF'
    && audio.toString('ascii', 8, 12) === 'WAVE';
}

export function subtitleTranscript(subtitles) {
  return subtitles.trim().split(/\r?\n[ \t]*\r?\n/u).flatMap(block => {
    const [, timing, ...lines] = block.split(/\r?\n/u);
    const timestamp = timing?.match(/^(\d{2,3}:\d{2}:\d{2})[,.]\d{3}\s+-->/u)?.[1];
    const body = lines.join(' ').trim();
    return timestamp && body && body !== '[BLANK_AUDIO]' ? ['[' + timestamp + '] Speaker: ' + body] : [];
  }).join('\n');
}

export async function transcribeAudio(audio, { executable, model, language }) {
  const directory = await mkdtemp(join(tmpdir(), 'stillroom-'));
  try {
    const input = join(directory, 'recording.wav');
    const output = join(directory, 'transcript');
    await writeFile(input, audio);
    await run(executable, ['-m', model, '-f', input, '-l', language, '-osrt', '-of', output, '-np', '-ng'], {
      timeout: 240_000,
      maxBuffer: 512_000,
      windowsHide: true,
    });
    return subtitleTranscript(await readFile(output + '.srt', 'utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
