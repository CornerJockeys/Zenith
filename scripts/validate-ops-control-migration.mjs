import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = path.join(
  repoRoot,
  'backend',
  'api',
  'migrations',
  '0001_ops_control.sql',
);
const migration = await readFile(migrationPath, 'utf8');
const db = new DatabaseSync(':memory:');

db.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function tableColumns(table) {
  return new Set(
    db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name)),
  );
}

function indexes(table) {
  return new Set(
    db.prepare(`PRAGMA index_list(${table})`).all().map((row) => String(row.name)),
  );
}

const requiredTables = ['ops_sessions', 'ops_audit_events', 'ops_idempotency'];
for (const table of requiredTables) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  assert(row?.name === table, `migration did not create ${table}`);
}

for (const column of [
  'session_id',
  'league_id',
  'discord_user_id',
  'tm_account_id',
  'source',
  'scopes_json',
  'issued_at',
  'last_activity_at',
  'expires_at',
  'revoked_at',
  'revoked_by_discord_user_id',
  'revoke_reason',
]) {
  assert(tableColumns('ops_sessions').has(column), `ops_sessions missing ${column}`);
}

for (const column of [
  'event_id',
  'league_id',
  'session_id',
  'operation_id',
  'event_type',
  'event_at',
  'actor_discord_user_id',
  'provider',
  'request_json',
  'result_json',
  'failure_json',
]) {
  assert(tableColumns('ops_audit_events').has(column), `ops_audit_events missing ${column}`);
}

for (const column of [
  'league_id',
  'idempotency_key',
  'operation_type',
  'operation_id',
  'request_hash',
  'status',
  'result_json',
]) {
  assert(tableColumns('ops_idempotency').has(column), `ops_idempotency missing ${column}`);
}

for (const index of [
  'idx_ops_sessions_league_expiry',
  'idx_ops_sessions_actor',
  'idx_ops_sessions_revoked',
]) {
  assert(indexes('ops_sessions').has(index), `ops_sessions missing index ${index}`);
}
for (const index of [
  'idx_ops_audit_league_time',
  'idx_ops_audit_session_time',
  'idx_ops_audit_operation_time',
]) {
  assert(indexes('ops_audit_events').has(index), `ops_audit_events missing index ${index}`);
}
for (const index of [
  'idx_ops_idempotency_operation',
  'idx_ops_idempotency_status',
]) {
  assert(indexes('ops_idempotency').has(index), `ops_idempotency missing index ${index}`);
}

const now = 1_788_763_000;
db.prepare(
  `INSERT INTO ops_sessions (
    session_id, league_id, discord_user_id, tm_account_id, source, scopes_json,
    issued_at, last_activity_at, expires_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'session-1',
  'TEST',
  '123456789012345678',
  'tm-account-1',
  'prod-plugin',
  '["stats.advanced"]',
  now,
  now,
  now + 3600,
  now,
  now,
);

db.prepare(
  `INSERT INTO ops_audit_events (
    event_id, league_id, session_id, event_type, event_at,
    actor_discord_user_id, source, scopes_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'event-1',
  'TEST',
  'session-1',
  'session.issued',
  now,
  '123456789012345678',
  'prod-plugin',
  '["stats.advanced"]',
  now,
);

let foreignKeyRejected = false;
try {
  db.prepare(
    `INSERT INTO ops_audit_events (
      event_id, league_id, session_id, event_type, event_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('event-bad-fk', 'TEST', 'missing-session', 'test', now, now);
} catch {
  foreignKeyRejected = true;
}
assert(foreignKeyRejected, 'ops_audit_events session foreign key is not enforced');

db.prepare(
  `INSERT INTO ops_idempotency (
    league_id, idempotency_key, operation_type, operation_id, request_hash,
    status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
).run('TEST', 'idem-1', 'room.provision', 'operation-1', 'hash-a', 'pending', now, now);

let duplicateKeyRejected = false;
try {
  db.prepare(
    `INSERT INTO ops_idempotency (
      league_id, idempotency_key, operation_type, operation_id, request_hash,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('TEST', 'idem-1', 'room.provision', 'operation-2', 'hash-b', 'pending', now, now);
} catch {
  duplicateKeyRejected = true;
}
assert(duplicateKeyRejected, 'duplicate league/idempotency key was not rejected');

let duplicateOperationRejected = false;
try {
  db.prepare(
    `INSERT INTO ops_idempotency (
      league_id, idempotency_key, operation_type, operation_id, request_hash,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('TEST', 'idem-2', 'room.provision', 'operation-1', 'hash-a', 'pending', now, now);
} catch {
  duplicateOperationRejected = true;
}
assert(duplicateOperationRejected, 'duplicate operation_id was not rejected');

let badStatusRejected = false;
try {
  db.prepare(
    `INSERT INTO ops_idempotency (
      league_id, idempotency_key, operation_type, operation_id, request_hash,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('TEST', 'idem-bad', 'room.provision', 'operation-bad', 'hash', 'unknown', now, now);
} catch {
  badStatusRejected = true;
}
assert(badStatusRejected, 'invalid idempotency status was not rejected');

db.prepare(
  `UPDATE ops_sessions
   SET revoked_at = ?, revoked_by_discord_user_id = ?, revoke_reason = ?, updated_at = ?
   WHERE session_id = ?`,
).run(now + 30, '987654321098765432', 'operator_requested', now + 30, 'session-1');

const revoked = db.prepare(
  `SELECT revoked_at, revoked_by_discord_user_id, revoke_reason
   FROM ops_sessions WHERE session_id = ?`,
).get('session-1');
assert(revoked.revoked_at === now + 30, 'revocation timestamp was not retained');
assert(
  revoked.revoked_by_discord_user_id === '987654321098765432',
  'revocation actor was not retained',
);
assert(revoked.revoke_reason === 'operator_requested', 'revocation reason was not retained');

console.log('OPS control migration validation passed.');
console.log(`- tables: ${requiredTables.join(', ')}`);
console.log('- foreign keys: enforced');
console.log('- idempotency uniqueness/status constraints: enforced');
console.log('- session revocation fields: verified');
