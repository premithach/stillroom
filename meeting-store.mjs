import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseTranscript } from './engine.mjs';

export function openMeetingStore(directory) {
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, 'meetings.sqlite'));
  database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  database.exec(
    'CREATE TABLE IF NOT EXISTS meetings (' +
    'id TEXT PRIMARY KEY, title TEXT NOT NULL, turns TEXT NOT NULL, created INTEGER NOT NULL)',
  );

  const sample = readFileSync(new URL('./demo.txt', import.meta.url), 'utf8');
  database.prepare('INSERT OR IGNORE INTO meetings VALUES (?, ?, ?, ?)')
    .run('demo', 'Q3 Product Kickoff', JSON.stringify(parseTranscript(sample)), 0);

  const insert = database.prepare('INSERT INTO meetings VALUES (?, ?, ?, ?)');
  const detail = database.prepare('SELECT id, title, turns FROM meetings WHERE id = ?');
  const list = database.prepare('SELECT id, title FROM meetings ORDER BY created DESC, id');
  const health = database.prepare('SELECT COUNT(*) FROM meetings WHERE id = ?');

  return {
    create(title, turns) {
      const meeting = { id: randomUUID(), title, turns };
      insert.run(meeting.id, title, JSON.stringify(turns), Date.now());
      return meeting;
    },
    get(id) {
      const meeting = detail.get(id);
      return meeting && { ...meeting, turns: JSON.parse(meeting.turns) };
    },
    list: () => list.all(),
    check: () => health.get('demo'),
    close: () => database.close(),
  };
}
