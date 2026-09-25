import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migration = await readFile(
  path.join(repoRoot, 'backend', 'api', 'migrations', '0002_player_registry.sql'),
  'utf8',
);
const db = new DatabaseSync(':memory:');
db.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

for (const table of ['player_tmid_sequences', 'player_records']) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  assert(row?.name === table, `migration did not create ${table}`);
}

const columns = new Set(
  db.prepare('PRAGMA table_info(player_records)').all().map((row) => String(row.name)),
);
for (const column of [
  'league_id',
  'tmid_number',
  'discord_user_id',
  'discord_name',
  'tm_name',
  'tmio_url',
  'tm_account_id',
  'created_by_discord_user_id',
  'created_at',
  'updated_at',
]) {
  assert(columns.has(column), `player_records missing ${column}`);
}

const now = 1_790_000_000;
db.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'Zenith',
  1,
  '123456789012345678',
  'Discord Driver',
  'TM Driver',
  'https://trackmania.io/#/player/585f60a0-137d-4be0-927c-fb93eff77391',
  '585f60a0-137d-4be0-927c-fb93eff77391',
  '123456789012345678',
  now,
  now,
);

let duplicateDiscordRejected = false;
try {
  db.prepare(
    `INSERT INTO player_records (
      league_id, tmid_number, discord_user_id, discord_name, tm_name,
      tmio_url, tm_account_id, created_by_discord_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'Zenith',
    2,
    '123456789012345678',
    'Other',
    'Other',
    'https://trackmania.io/#/player/d789d7d0-adf8-4fbd-8449-48aa47e61e1d',
    'd789d7d0-adf8-4fbd-8449-48aa47e61e1d',
    '123456789012345678',
    now,
    now,
  );
} catch {
  duplicateDiscordRejected = true;
}
assert(duplicateDiscordRejected, 'duplicate Discord identity was not rejected');

let duplicateAccountRejected = false;
try {
  db.prepare(
    `INSERT INTO player_records (
      league_id, tmid_number, discord_user_id, discord_name, tm_name,
      tmio_url, tm_account_id, created_by_discord_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'Zenith',
    3,
    '987654321098765432',
    'Other',
    'TM Driver',
    'https://trackmania.io/#/player/585f60a0-137d-4be0-927c-fb93eff77391',
    '585f60a0-137d-4be0-927c-fb93eff77391',
    '987654321098765432',
    now,
    now,
  );
} catch {
  duplicateAccountRejected = true;
}
assert(duplicateAccountRejected, 'duplicate Trackmania account was not rejected');

console.log('Player registry migration validation passed.');
