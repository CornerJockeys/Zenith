import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpsControlStore } from '../backend/api/src/ops-control-store.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);
const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function d1Result(changes = 0) {
  return { success: true, meta: { changes } };
}

function createD1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              const result = db.prepare(sql).run(...values);
              return d1Result(Number(result.changes ?? 0));
            },
            async first() {
              return db.prepare(sql).get(...values) ?? null;
            },
          };
        },
      };
    },
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const store = new OpsControlStore(createD1Adapter(sqlite));
const session = {
  sessionId: 'session-store-test',
  leagueId: 'TEST',
  actor: {
    discordUserId: '123456789012345678',
    tmid: 'TM17',
    tmidNumber: 17,
    tmAccountId: 'tm-account-test',
  },
  source: 'prod-plugin',
  scopes: ['prod.control', 'stats.advanced'],
  issuedAt: 1000,
  lastActivityAt: 1000,
  expiresAt: 4600,
};

await store.putSession(session);
let stored = await store.getSession(session.sessionId);
assert(stored?.sessionId === session.sessionId, 'session was not stored');
assert(stored.leagueId === 'TEST', 'stored session has wrong league');
assert(stored.actor.discordUserId === session.actor.discordUserId, 'stored Discord actor changed');
assert(stored.actor.tmidNumber === 17, 'stored TMID number changed');
assert(stored.actor.tmid === 'TM17', 'stored TMID changed');
assert(stored.actor.tmAccountId === session.actor.tmAccountId, 'stored TM account changed');
assert(
  JSON.stringify(stored.scopes) === JSON.stringify(session.scopes),
  'stored scopes changed',
);
assert(stored.revokedAt === null, 'fresh session should not be revoked');

await store.putSession({
  ...session,
  lastActivityAt: 1200,
  expiresAt: 4800,
});
stored = await store.getSession(session.sessionId);
assert(stored.lastActivityAt === 1200, 'session renewal did not persist last activity');
assert(stored.expiresAt === 4800, 'session renewal did not persist expiry');

await store.appendAuditEvent({
  eventId: 'audit-store-test',
  leagueId: 'TEST',
  sessionId: session.sessionId,
  eventType: 'session.issued',
  eventAt: 1000,
  actor: session.actor,
  source: session.source,
  scopes: session.scopes,
  request: { operation: 'session.issue' },
});
const audit = sqlite
  .prepare('SELECT event_type, session_id, actor_tmid_number, request_json FROM ops_audit_events WHERE event_id = ?')
  .get('audit-store-test');
assert(audit?.event_type === 'session.issued', 'audit event was not stored');
assert(audit.session_id === session.sessionId, 'audit session linkage changed');
assert(audit.actor_tmid_number === 17, 'audit TMID actor changed');
assert(JSON.parse(audit.request_json).operation === 'session.issue', 'audit request JSON changed');

const firstClaim = await store.claimIdempotency({
  leagueId: 'TEST',
  idempotencyKey: 'request-1',
  operationType: 'room.provision',
  operationId: 'operation-1',
  requestHash: 'hash-a',
});
assert(firstClaim.status === 'pending', 'first idempotency claim must be pending');
assert(firstClaim.matchesRequest === true, 'first idempotency claim must match its request');

const replayClaim = await store.claimIdempotency({
  leagueId: 'TEST',
  idempotencyKey: 'request-1',
  operationType: 'room.provision',
  operationId: 'operation-ignored-on-replay',
  requestHash: 'hash-a',
});
assert(replayClaim.operationId === 'operation-1', 'idempotent replay must return original operation');
assert(replayClaim.matchesRequest === true, 'matching replay should be recognized');

const conflictingClaim = await store.claimIdempotency({
  leagueId: 'TEST',
  idempotencyKey: 'request-1',
  operationType: 'room.provision',
  operationId: 'operation-conflict',
  requestHash: 'hash-different',
});
assert(conflictingClaim.matchesRequest === false, 'same key with different request hash must conflict');
assert(conflictingClaim.operationId === 'operation-1', 'conflict must not replace original operation');

await store.updateIdempotencyResult({
  leagueId: 'TEST',
  idempotencyKey: 'request-1',
  status: 'succeeded',
  result: { activityId: 42 },
});
const completedClaim = await store.claimIdempotency({
  leagueId: 'TEST',
  idempotencyKey: 'request-1',
  operationType: 'room.provision',
  operationId: 'operation-retry',
  requestHash: 'hash-a',
});
assert(completedClaim.status === 'succeeded', 'completed idempotency status was not retained');
assert(completedClaim.result?.activityId === 42, 'completed idempotency result was not retained');

const revoked = await store.revokeSession({
  sessionId: session.sessionId,
  revokedAt: 1300,
  revokedByDiscordUserId: '987654321098765432',
  reason: 'operator_requested',
});
assert(revoked === true, 'first revocation should update the session');
stored = await store.getSession(session.sessionId);
assert(stored.revokedAt === 1300, 'revocation timestamp was not stored');
assert(stored.revokedByDiscordUserId === '987654321098765432', 'revocation actor changed');
assert(stored.revokeReason === 'operator_requested', 'revocation reason changed');

const revokedAgain = await store.revokeSession({
  sessionId: session.sessionId,
  revokedAt: 1400,
  revokedByDiscordUserId: '987654321098765432',
  reason: 'second_attempt',
});
assert(revokedAgain === false, 'already-revoked session should not be mutated again');
stored = await store.getSession(session.sessionId);
assert(stored.revokedAt === 1300, 'second revocation overwrote original timestamp');
assert(stored.revokeReason === 'operator_requested', 'second revocation overwrote original reason');

let invalidStatusRejected = false;
try {
  await store.updateIdempotencyResult({
    leagueId: 'TEST',
    idempotencyKey: 'request-1',
    status: 'banana',
  });
} catch (error) {
  invalidStatusRejected = error?.message === 'invalid_idempotency_status';
}
assert(invalidStatusRejected, 'store accepted an invalid idempotency status');

console.log('OPS control store contract checks passed.');
console.log('- session create/read/renew: verified');
console.log('- audit persistence: verified');
console.log('- idempotent replay/conflict/result: verified');
console.log('- one-way revocation: verified');
