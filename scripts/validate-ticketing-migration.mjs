import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migration = await readFile(
  path.join(repoRoot, 'backend', 'api', 'migrations', '0003_ticketing.sql'),
  'utf8',
);
const db = new DatabaseSync(':memory:');
db.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

for (const table of ['ticket_sequences', 'tickets']) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  assert(row?.name === table, `migration did not create ${table}`);
}

const columns = new Set(
  db.prepare('PRAGMA table_info(tickets)').all().map((row) => String(row.name)),
);
for (const column of [
  'league_id',
  'ticket_number',
  'discord_guild_id',
  'opener_discord_user_id',
  'tag',
  'parent_channel_id',
  'thread_id',
  'status',
  'created_at',
  'opened_at',
  'closed_at',
  'closed_by_discord_user_id',
  'transcript_channel_id',
  'transcript_message_id',
  'transcript_url',
  'failure_reason',
]) {
  assert(columns.has(column), `tickets missing ${column}`);
}

const insert = db.prepare(
  `INSERT INTO tickets (
    league_id, ticket_number, discord_guild_id, opener_discord_user_id,
    tag, parent_channel_id, status, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);
insert.run(
  'Zenith',
  1,
  '1551670368463495249',
  '111111111111111111',
  'admissions',
  '1553171019248959498',
  'open',
  1_790_000_000,
);

let duplicateActiveRejected = false;
try {
  insert.run(
    'Zenith',
    2,
    '1551670368463495249',
    '111111111111111111',
    'admissions',
    '1553171019248959498',
    'creating',
    1_790_000_001,
  );
} catch {
  duplicateActiveRejected = true;
}
assert(duplicateActiveRejected, 'multiple active tickets for one opener were not rejected');

db.prepare(
  `UPDATE tickets
   SET status = 'closed', closed_at = ?
   WHERE league_id = ? AND ticket_number = ?`,
).run(1_790_000_010, 'Zenith', 1);

insert.run(
  'Zenith',
  2,
  '1551670368463495249',
  '111111111111111111',
  'admissions',
  '1553171019248959498',
  'creating',
  1_790_000_011,
);

console.log('Ticketing migration validation passed.');
