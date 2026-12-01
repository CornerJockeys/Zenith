# Zenith integration commissioning checklist (IF)
Status: planned, not commissioned. Draft PR #25. Source-level CI is not live acceptance.
## Release gates (do not enable production routing/activation until satisfied)
- [ ] Record final PR head, all eight green workflows, reviewed schema and migration sequence through 0104; validate isolated backup/restore and forward migration. Confirm no production database/bucket credentials in sandbox.
- [ ] IG-CLIENT-01a: inventory actual Discord applications, bot users, guild installations, token ownership, interaction endpoints/gateway owners and slash-command manifests. No overlapping command/control ownership. Explicitly approve separation or unified ownership before registration.
- [ ] IG-CLIENT-04b: enumerate nine static routes by purpose and consuming app; review real channel audiences including role membership, administrator/owner bypass, private-thread access for opener and staff, registration identifiers, transcript attachments. No public fallback. Verify each consumer on its own token.
- [ ] Provision scoped read/proof/action credentials independently (64 hex, distinct) and pinned OPS app ID on both sides, without printing credentials. Coordinate routing cutover with both processes stopped/ready as appropriate; do not revert routing flag while active pointers exist. Activation interlock remains false until actual ownership/privacy readiness confirmed. No auto send on startup.
- [ ] Admin UI isolated browser/mobile checks: permissions, draft/active separation, stale and concurrent revisions, disabled behavior, proof expiration, separate Worker and OPS neutral tests, panel publish/adopt/retire exact ID, stale controls, uncertain reconciliation. Confirm old panel retirement before moving traffic; no ticket/thread deletion. Verify existing historical panels by actual owner before publication (recent scan is not exhaustive).
- [ ] IG-CLIENT-02a/b: simulate Discord 429, rejection, lost acknowledgment, concurrent send, stale route, expired claim. Observe durable outcomes; human finding != provider receipt. Deliberate new neutral test only; no automatic domain replay. Domain notice recovery and historical action readback limitations recorded, not declared closed.
- [ ] Match evidence: isolated Openplanet compile/runtime and multiplayer recording, manual/provider room identity, all raw rounds including warmups, independent receipts incl duplicate bytes, R2 private readback, parser compatibility and correction/version gates. IG-MATCH-04a warmup classification and actual source acceptance.
- [ ] Activity/mobile: authenticated historical stats/cards and receipts, live queue/check-in bridge with dedicated TLS ingress, timeout/rate limit, origin/pinned identity, fresh read, no queue mutation. Verify real latency and browser interactions.
- [ ] Preserve deferred provider auth, automatic room provisioning, official scoring/publication, salary/economy activation and command registration until explicit approval and evidence.
## Acceptance and rollback
For each check record date, environment, build SHA, tester, expected/observed outcome and sanitized evidence reference. Stop on isolation/ownership/privacy mismatch or unknown delivery. No blind replay, no rollback to static channels with active revisions; coordinated stop and new audited revision as appropriate. No production merge, deployment, remote migration or live Discord writes authorized by this checklist. Obtain explicit user approval before performing them.

## IF preflight — 2026-11-30 (Central)
- aba60ee: 7/8 CI green; Match-Day Workflows failed in requestServiceAction with SQLite syntax error. Its earlier isolated-environment suite passed 8/8, fresh-schema validator reported 105 migrations, and calendar tests passed 14/14. OPS workflow green. This is not final head acceptance.
- Remediation separates rate, active pointer, in-flight, unresolved and duplicate-panel guards into named CTEs and independent predicates; adds positive migrated-schema panel adopt/test/retire/republication fixtures. Exact-target human finding or existing target is required to investigate an unresolved panel; generic lifecycle requests cannot bypass an active claim. An adopted panel blocks a different adoption until retirement. Final CI pending.
- Repository configuration declares testing-only TEST_CONTROL_DB and TEST_RECORDINGS_BUCKET, while production declares OPS_CONTROL_DB and RECORDINGS_BUCKET. Existing sandbox runbook records operator-reported commissioning at 76592d6 (deployment version 8345ccd6-ba1e-4a21-b37f-69a11d1c3469); do not infer current deployed SHA, secret inventory, resource health or schema state from that report.
- **Isolation boundary:** existing testing Worker intentionally routes only sandbox endpoints. Production Activity OAuth, Discord channel proof/action and real Discord delivery are not exposed there. Validate those contracts with injected fixtures first; separate explicitly approved isolated Discord app/guild/Activity commissioning design is required for live acceptance. Do not bypass production-only guards by pointing production mode at test resources.
- **Next approval:** isolated testing-only migration inventory, backup/restore and dry-run, then testing deployment; never production. Use the runbook and record operator-visible evidence. Openplanet game/runtime and actual Discord application/channel ownership require operator participation; no credentials should be pasted into chat.

## IF1 — source acceptance and operator handoff (2026-11-30 Central)
**Source baseline accepted:** 21c67a048c4ed079ea0737791c086168cc71d6bf, all eight PR workflows successful (Match-Day 46582184145, OPS 46582183973, packaging 46582184029). IE source implementation closed at this SHA; live gates remain open. Recorder manifest 0.0.9, sandbox-only source package artifact zenith-recorder-testing (15454859338, not expired at inspection), [packaging run](https://github.com/CornerJockeys/Zenith/actions/runs/46582184029). Artifact is not a compiled plugin; actual game testing required.

User authorized proceeding with isolated commissioning, not production. Existing deployment workflow runs only on main and targets zenith-prod/default Worker, so it is not usable for this task. No Cloudflare account connector/authorized shell available in current chat; remote migration list, backups and deployment cannot be inspected here. A read-only attempt at sandbox health URL was inaccessible from this client, which is not evidence of outage. Current live state remains unknown.

### Operator preflight (read-only remote operations)
Use a clean separate checkout/worktree of accepted SHA, Node 24 and authorized local Wrangler session. Do not expose tokens. From repository root:
```powershell
git rev-parse HEAD
git status --short
npm install --prefix activity
npm run --prefix activity build
Set-Location backend/api
npx wrangler@4.125.0 d1 migrations list zenith-test --env testing --remote
npx wrangler@4.125.0 secret list --env testing
npx wrangler@4.125.0 deploy --env testing --dry-run
Invoke-RestMethod 'https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health'
```
Confirm exact test Worker name, TEST_CONTROL_DB (zenith-test), TEST_RECORDINGS_BUCKET (zenith-test-recordings), testing mode, no cron/routes, preview URLs disabled, only test credentials. Return sanitized pending migration list, dry-run bindings and health status; secret names only, never values. Health is configuration-only and does not attest deployed SHA. Verify test database recovery point/backup and restore plan via authorized Cloudflare tooling before any mutation. Do not apply or deploy on discrepancy. No production secret synchronization or workflow dispatch. After preflight evidence is reviewed, use only the explicit testing environment and database for migration/application and deployment as authorized; record migration inventory and deployed version. No live run claimed.

### IF next boundary
The sandbox remains isolated from Discord/Activity production endpoints. Live Discord/Activity acceptance must use a separately approved isolated application/guild/transport topology; no switching testing Worker to production mode. Continue IG evidence register for recorder runtime, independent receipts and privacy/ownership tests. No new source feature scope planned.
