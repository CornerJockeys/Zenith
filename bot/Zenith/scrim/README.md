# Zenith Scrim Bot

This directory is the Zenith scrim-bot workspace.

The reusable queue, persistence, player-resolution, map-selection, and room-provisioning code has been retained from the TM League Setup foundation. Zenith-specific competitive behavior is intentionally **not commissioned yet**. The bot must not inherit another league's divisions, maps, room settings, eligibility rules, integrations, or presentation assets merely to make the workspace appear complete.

## Current state

- package identity: `@zenith/scrim-bot`;
- league identity: `Zenith`;
- queue/check-in behavior: disabled by generated configuration;
- divisions and teams: not configured;
- scrim map pool: not configured;
- Nadeo Club/room policy: not configured;
- external league integration: disabled;
- eligibility thresholds: not configured;
- player-card presentation: not configured; `/player` currently returns neutral text profile information.

Attempts to use `/queue` or `/checkin` while the scrim module is disabled return a clear unavailable message rather than falling back to inherited rules.

## Isolated four-player manual scrim testing (source available, not commissioned)

The production/generated queue policy above **remains disabled**. There is now an opt-in development-only runtime queue path which consumes `src/config/development-queue.ts`; it does not enable competitive queues or automatic provider room creation.

To prepare **a separately commissioned testing bot**, supply:

- `ZENITH_COMPETITION_ENVIRONMENT=testing`
- `TM_LEAGUE_API_BASE_URL=https://zenith-api-test.zenithtrackmania.workers.dev` (exact; production URLs and alternate paths fail closed)
- `SCRIM_RECORDING_SEASON_ID=sandbox-weekend`
- `SCRIM_COORDINATOR_TOKEN` — the distinct, private 64-character lowercase hex value commissioned as `TEST_SCRIM_COORDINATOR_TOKEN` on the isolated Worker
- `SCRIM_DEVELOPMENT_MAPS_JSON` — JSON array with 1–32 **real operator-selected** map entries, e.g. `[{"key":"test-map","uid":"REAL_UID_FROM_OPERATOR","name":"Test Map"}]`. This is a format example only; the shown UID is not a real map UID.
- A **separately verified isolated PostgreSQL** `DATABASE_URL`, the testing Discord application/guild settings, and compatible migrated PG schema.

Backend testing Worker must separately enable `TEST_SCRIM_COORDINATOR_ENABLED=true` and store the distinct `TEST_SCRIM_COORDINATOR_TOKEN` as a private testing secret. It uses existing `TEST_CONTROL_DB` / `TEST_RECORDINGS_BUCKET`, never production D1/R2; the current sandbox Recorder commissioning check also applies. These flags/secrets are **not** set or deployed by source commits. The test coordinator permits manual lifecycle, participant reads and manual JSON evidence intake, **not** provider room reporting/creation, competitive rating, publication, or role operations. Testing cron remains disabled; existing operator-triggered isolated evidence recovery is needed to process pending scrim recordings.

The standalone Discord `/queue join|retry|leave` and `/checkin` can use the exact `development` queue key only when explicitly configured. Other generated competitive queues remain unavailable. The offline command inventory conditionally exposes the development option if the testing variables are explicitly present. **Command registration is still deliberately blocked** by `scripts/deploy-commands.ts` pending command ownership review and operator authorization. Do not bypass it by bulk-registering a competing command manifest.


**Discord delivery blocker:** the existing Zenith Worker handles the signed `/interactions` HTTP endpoint, whereas this standalone scrim bot currently implements `/queue` and `/checkin` through `interactionCreate` Gateway handlers. Discord's official documentation says HTTP and Gateway interaction delivery are mutually exclusive for one application. **The presence of this test queue in a standalone command manifest does not mean the official Zenith application can invoke it.** Verify the actual live application's interaction mode using the existing read-only `scripts/inspect-discord-ownership.mjs`; do not bulk-register competing commands or remove the HTTP endpoint to force Gateway dispatch. The agreed single-app path requires an approved Worker-owned command/transport adapter to the existing scrim coordinator, using real backend authority rather than another queue implementation. Until that's implemented and acceptance-tested, queue/check-in remain an explicit Discord testing-update blocker. Reference: https://github.com/discord/discord-api-docs/blob/main/developers/interactions/receiving-and-responding.mdx.

Before enabling these settings, confirm the live Worker and PostgreSQL resources are physically isolated, real map UIDs are correct, permissions are limited to consenting testers, and that an authorized operator controls command registration. Then validate a four-player 2v2 session, check-ins, frozen plan, manual room, recording receipt, parser recovery and clearly unverified observation display. Nothing in this section constitutes permission for production deployment, scoring/credit activation, or PR merge.

## Repository boundary

`bot/<LEAGUE_ID>/<BOT_TYPE>/` is the deployment boundary for league-specific bot instances. Reusable behavior should remain neutral so Zenith policy enters through canonical configuration or adapters instead of being embedded in the queue, persistence, identity, or room-provisioning core.

Internal boundaries:

- `src/core/` — queue, scrim, eligibility, map-selection, match-plan, room-provisioning, player-profile, and domain contracts. No Discord transport, SQL, or league-provider assumptions.
- `src/discord/` — Discord command and interaction transport.
- `src/community-card/` — neutral renderer/runtime types retained for future Zenith presentation work.
- `src/persistence/` — database repositories and migrations.
- `src/integrations/` — external-system adapters.
- `src/generated/` — transitional Zenith configuration placeholders. These remain disabled until canonical Zenith inputs are defined.
- `scripts/` — deployment/development utilities such as migrations and Nadeo authentication probes.

## Database

The bot uses PostgreSQL through `DATABASE_URL`. The checked-in `compose.yaml` provides a local PostgreSQL 16 instance named `zenith_scrim`.

The database owns bot-domain state such as queue entries, scrim sessions, participants, planned maps, side assignments, eligibility adjustments, room plans, and the event outbox. Canonical Zenith roster, player identity, team, and league-policy data belong to the backend/configuration layer instead.

## Local development

Install dependencies and run migrations with:

```bash
npm install
npm run db:migrate
```

Available development commands are defined in `package.json`, including:

```bash
npm run dev
npm run build
npm test
npm run discord:register
npm run test:nadeo-room-lifecycle
```

The live Nadeo room lifecycle script currently exits without writes while Zenith room configuration is disabled.

## Commissioning the scrim system

Before adding `bot.scrim` to an active Zenith profile, define the required Zenith-owned inputs under `config/leagues/Zenith/`:

- queue/division policy;
- scrim size and eligibility policy;
- logical map pool and Trackmania variants;
- Nadeo Club and room naming/policy;
- integration mode/provider, if one is needed;
- presentation/card behavior, if enabled.

Then regenerate the bot artifacts with the league-config sync tooling and validate the bot as a Zenith implementation. Do not edit generated placeholders to recreate another league's behavior.

## Discord surface

The retained command surface includes `/queue`, `/checkin`, and `/player`. Until commissioning is complete:

- `/queue` and `/checkin` are disabled;
- `/player` can resolve a Zenith profile from the API and returns neutral text information;
- no salary, franchise-staff, legacy eligibility, or other league-specific presentation assumptions are applied.

Real Discord, Ubisoft, Nadeo, database, and refresh-token credentials must remain outside tracked repository files and logs.

### Room report synchronization and closure
`SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED=false` is the default. After isolated PG/D1 migration and end-to-end acceptance, an operator may enable this reporting-only worker with the existing recording coordinator configuration. It forwards immutable room journal events before the recording worker attempts closure; a durable fence prevents closure from racing pending reports. It does not enable room creation, teardown, credentials, competitive credit, or queue modules. Deploy both database schemas and the compatible Worker together before testing this flag. Do not enable in production from this PR.

IC1 ownership warning: verify distinct Discord application/guild configuration and interaction transport before running discord:register; bulk replacement and incompatible player roots can erase commands. See [audit](../../../docs/discord-command-ownership.md) and IG-CLIENT-01a. Queue and check-in behavior unchanged.

ID1a (2026-11-29): user confirmed recorder-first direction and per-development-message living-doc updates, including added/removed/changed behavior and validation. Prior 2b77a15 passed 8/8 CI. Implemented read-only /queue status in existing standalone scrim command root; resolve invoking Discord account through canonical coordinator, require exact stored league/TMID/Discord association, one PostgreSQL statement reads current queue entries and forming/checkin/active/submitted sessions, aggregate check-in counts only, no other participant IDs, no room credentials or policy decisions. Ephemeral response deferred before I/O, generic unavailable error, disabled queues still readable; multiple sessions shown without implicit selection, all-ready checkin explicitly not activation. Bounded 10 entries of each type, truncation disclosed. Added migrated-PG regression for identity/league isolation, all-ready pending, disabled status and cancellation; CI pending. No new migrations or queue activation. Audit: existing queue join, leave, check-in, timeout sweep, admission rechecks and frozen plan exist; join checks duplicates only in same queue, current-session lookup selects latest even if multiple, formation serializes only league/queue. Do not change multi-queue or requeue policy implicitly; next ID1b audit actual persistence constraints and race-safe lifecycle/ambiguity handling, timeout/retry acceptance; ID2 manual room and intake remains next after ID1. No live test/deploy/registration/provider writes.

ID1b (2026-11-29): ID1a d769c49 passed all eight CI workflows. Hardened existing coordinator paths: same league-wide transactional advisory lock on queue insert and formation; duplicate same-queue insert rejected even under concurrent requests; same-queue live-session retry rejected; FIFO selected field containing any duplicate or already forming/checkin/active player is not consumed or formed, even across queues. Multiple queue memberships remain allowed; submitted sessions do not block new formation. No automatic queue cleanup/requeue or bypass of occupied FIFO head, no new participation/timeout policy. Check-in selection only considers checkin sessions and rejects multiple, exact invoking Discord binding checked, conditional first-write wins under session row lock shared with cancellation/activation, no duplicate check-in event on retry; leave only reports/emits when actual row removal wins. Timeout sweep reads final cancelled field; cancellation cannot receive late check-in, Discord no longer reports cancelled check-in as success. Existing frozen-plan retry and activation compare-and-set retained. Tests added for concurrent inserts/formation/leave/check-ins, immutable timestamp, cancelled write, ambiguous/foreign check-in. CI pending; no live acceptance. Limits: advisory lock coordinates these service paths, not arbitrary database writers/rolling old binaries; existing historical conflicts require review; event publication remains separate from write, outbox recovery not guaranteed; blocked FIFO may need a later join/explicit recovery; deadline still sweep-based, no changed timeout policy. Next ID1c complete lifecycle UX and retry/recovery audit (outbox, blocked FIFO, deadline, existing duplicate records), then ID2. No migrations, deploy, queue enablement, provider or registration writes.

ID1c (2026-11-29): ID1b 9565ec4 passed 8/8 CI. PostgreSQL queue join/leave, formation, first check-in, check-in cancellation and registered manual-room activation now append lifecycle events within the same state transaction; failed event insert rolls back state. QueueService suppresses separate event writes for repositories advertising atomic support; memory/other adapters retain fallback events. Manual-room activation explicitly incompatible with a room factory when atomic started event is enabled; no automatic room work. Existing outbox schema reused (0001 already provides partial same-queue uniqueness). /queue retry is explicit owner/admission-checked retry of unchanged FIFO membership; no extra join, timestamp change, priority bypass or automatic requeue, retains exact same formation guard; membership check precedes formation so a concurrent leave can still trigger normal formation of remaining eligible FIFO players, never insert/restore an entry. Existing all-ready /checkin retry preserves frozen plan and admission, existing cancellation/recording sync remain; no automatic activation retry, no altered sweep-based timeout. Synthetic regression covers rollback on outbox failure and one event per successful transition, retry ownership and unchanged entry, manual activation event; CI pending. Durable events are not Discord delivery; current immediate reply/mentions remain best-effort, no dispatcher/channel configured. IE will own configured notification routing/consumer, IF validate real interaction latency, duplicate/lost ack and delivery. Existing historical missing events not invented/backfilled; old conflicting sessions need review. ID1 source baseline complete subject to CI; next ID2a audit manual room context and participant recording intake, preserve no provider automation or source approval. No remote migrations/deploy/live registration/queue activation.

ID2a (2026-11-29): ID1c 4e6f5c6 passed all eight CI workflows; ID1 source baseline CI validated, live IF/IE gaps retained. Shared readScrimParticipantContext now reuses D1 participant registry, current linked Discord/TMID, integrity-checked frozen plan, own frozen account/Discord binding, backend activation and reported room. Legacy participant context remains readable without plan/side; frozen mismatch fails closed. Repeated read/generation check, exact environment sandbox scope, no join/auto-binding/competitive-credit grant. Recorder existing scrim context route adds queue/policy, activation state, own side, ordered map keys/UIDs and manual/unreported versus stale/reported room status; existing fields retained. Trusted coordinator POST /v1/internal/scrim-intake/:id/participant-context uses exact actor fields and existing bearer; /queue room session:<id> ephemeral explicit linked-owner read, no provider credentials, no other player identity, no implicit selection, no room write or join link. Manual room arrangement remains external; absence of report does not mean a room exists or is ready. Source audit found manual scrim Discord attachment fallback still missing; recorder intake and owner receipt already exist; ID2b implement participant-only manual JSON submission and shared immutable archive/status, preserve evidence and no official scoring. Existing player-room-access grant remains uncommissioned; no new native access or automatic provisioning. Full-schema regression added for owner mismatch, scope, no-store, auth, parity; CI pending, no Openplanet or live Discord. New command inventory only, no registration, remote migration, deployment or queue activation.


### ID2b.1 checkpoint (2026-11-30)

ID2a e1e9644 passed all eight CI workflows. Approved provisional Discord names: `/queue submit session file` and `/queue receipt receipt`; naming cleanup deferred to ID4. ID2b.1 adds explicit immutable scrim receipt source and username snapshot for new authenticated uploads (superseded security correction below), preserves historical source as unknown (no attribution backfill), and verifies stored body length/hash before archive acknowledgment. Existing receipt IDs, independent duplicate receipts, raw evidence and processing/source-acceptance rules remain unchanged. Recorder transport supplies authenticated source and actor; manual transport is not exposed until ID2b.2. Migration 0093 is source-only, not remotely applied. Regression coverage added; CI pending. IG-SCRIM-03a remains open for manual adapter, real export compatibility and live acceptance. No deployments, command registration, queue activation, provider provisioning or scoring authorization.


### ID2b.1 security and CI correction

Commit 69631fe passed 7/8 workflows; Match-Day Workflows failed in the recorder-auth fixture because migration 0093 was omitted and the R2 mock lacked get/arrayBuffer. Both fixture gaps corrected. User confirmed username for human-readable audit and no Discord ID copied into new scrim receipt/log provenance. Uncommissioned migration 0093 revised in place: nullable immutable submitting_username from the backend linked player's discord_name, no Discord ID receipt column; TMID remains authoritative and Discord identity checks remain in authentication. Snapshot is informational, not a retry key; missing names remain null, historical source remains unknown. Capability-event logger no longer prints Discord IDs. Existing match receipt provenance and capability token contracts are not changed; broader privacy audit remains outstanding. ID2b.2 still pending; no remote migration, deployment, queue activation or registration. CI pending.


### ID2b.2 checkpoint

ID2b.1 corrective commit 92963b2 passed all eight CI workflows. ID2b.2 implements provisional `/queue submit session file` and `/queue receipt receipt` under the standalone scrim bot, private replies and configured guild scope. Manual uploads use authenticated coordinator transport, exact current participant context before/after bounded bytes, existing immutable archive and backend username snapshot; no Discord ID copied into receipts. Discord CDN allowlist, HTTPS, no redirects, actual 5 MiB and attachment-size checks. A stable UUID derived from the interaction ID supports repeat handling of that interaction; a new invocation is separate evidence, not content deduplication. Receipt lookup derives session from owner-scoped receipt and reuses shared status, no raw object keys or other identities. Archive acknowledgment is not scoring, parsing, official result or credit. Existing testing Worker route lock is unchanged; synthetic handler tests exercise isolated D1/R2. No additional migration, registration, deployment, queue enablement, provisioning or source policy changes. Real exports, live latency, interrupted delivery and sandbox commissioning remain IG-SCRIM-03a/IF acceptance gaps. CI pending; next ID3 only after green CI.


### ID3 direction — player scrim history and future profile highlights (2026-11-30)

ID2b.2 commit 9361fd3 passed all eight CI workflows; source implementation validated, not commissioned. User requests recent personal scrim retrieval and future ability to save selected scrim performances to player cards, displaying only that player's score and best times, not the full scrim card. Keep private raw/derived R2 evidence, D1 participant/session/receipt indexes and authenticated backend retrieval; no direct R2 access or new raw evidence export. Distinguish receipt ownership (own uploads only) from session history (authenticated registered participation, even when another participant submitted evidence). Return one session per scrim, not per receipt; bounded recent-first history with explicit continuation, canonical session identity, status and authorized sanitized detail/card. Provisional UX proposal: /queue history, latest three sessions by default, older sessions available; final naming, page size, sorting timestamp and client parity to be settled in ID3/ID4/IE. No invented or prematurely official scores/times: distinguish pending, cancelled, reviewed, held, stale and authoritative results; keep source acceptance, economic and competitive credit gates unchanged. Future player-card highlights are player-selected references to their own authorized personal performance, not copies of raw evidence or full scrim cards; display personal score and per-map personal best times where supported, respect corrections/holds and distinguish observed/candidate from official; no manual statistic edits. Save/pin persistence, visibility, limit, removal and public display rules remain future design, not implemented or authorized for public release. No new schema or runtime changes in this documentation checkpoint; live acceptance remains open.


### ID3a — personal scrim history

Recorder 0.0.9 commit 917cadf passed all eight CI workflows (source only, Openplanet acceptance retained). ID3a implements shared participant history read and provisional private /queue history with optional continuation. Three sessions per page, descending registration timestamp then session ID, including cancelled, collecting and closed records across seasons; testing restricted to sandbox-weekend. Registered participation and current linked TMID authorize history independently of uploader, without staff overrides, even if a player changes name. No raw evidence, storage keys, submitter IDs or other participant identities returned. Session-level evidence state is recorded metadata only, not body reverified; current review/hold/staleness semantics shared with receipt status. No scores or times until ID3b defines sanitized source-dependent detail; competitiveCreditConfirmed always false. Bounded continuation expires after five minutes, actor/league/environment/generation scoped and never substitutes for authorization. Page is a live view bounded by registration timestamp, not immutable snapshot. Cursor option is provisional pending ID4 UX cleanup. Activity and Recorder history presentation deferred to parity/IE; no sandbox routing unlocked. New participant and receipt indexes in uncommissioned migration 0094 support bounded history lookups; no remote migration or deployment. Tests added for paging, identity, environment, non-uploader history and privacy; CI pending. Future saved profile performance references remain deferred.


### ID3b.1 — participant scrim performance card data

ID3a follow-up ab18da4 passed all eight CI workflows. ID3b.1 adds private participant-scoped /queue card session and reusable sanitized read model, using the existing immutable reviewed scoring candidate and current correction successor rather than independent score calculation from raw uploads. Holds, stale revisions, missing review, legacy accepted result and unsupported development reviews suppress statistics. Read integrity checks, current frozen plan/registry alignment, actor binding, evidence revision, generation and review row recheck; no staff bypass, no Discord/account IDs, storage keys, receipts or review reasons. Only current calculated candidate points, side totals, per-map player points and explicit reported finished-run times from selected scoring rounds; best time is minimum known per map, null when absent, with timing coverage. Never substitute bestTime or zero for missing timing, no official result/credit/verified scoring. Text card adapter initially shows personal score/times and team totals, not an image or full field render; shared data includes participant TMIDs and side/per-map metrics for future card renderer. Full graphical scrim card, richer stats, Activity/Recorder presentation and saved highlights remain follow-up ID3b.2/IE. Provisional command name subject to ID4; no new migration, source policy, deployment or command registration. CI pending.


### ID3b.2 — graphical scrim cards and deferred performance rating

ID3b.1 commit 0b6c751 passed all eight CI workflows. ID3b.2 adds deterministic PNG rendering via existing Sharp dependency from sanitized reviewed candidate data only, no raw evidence access, no additional scorer, no remote images or assets required. /queue card session [map] stays ephemeral and participant-authorized. Default full scrim overview shows both teams, all registered participants' points/finishes/DNFs and ordered map totals; optional one-based map occurrence displays both teams and each player's points, finishes, DNFs, best reported time and timing sample coverage. Repeated UIDs remain distinct occurrences. Invoking participant highlighted; historical frozen Trackmania display name with TMID fallback, never Discord ID/account ID, review notes or receipt identities. Unavailable/held/stale/unsupported states return text only; rendering failure uses bounded text summary. Explicit reviewed candidate/no official scoring or credit and evidence/review revision labels are included on the PNG; downloaded copies are historical snapshots, fresh lookup reflects corrections. On-demand render only, no additional R2 card copies. Activity/Recorder UI parity remains later. User explicitly requests future league-relative performance scoring metric 0–100 for display; shelved, not calculated or displayed now, no invented values, weights, normalization, sample threshold or salary/ELO/eligibility linkage. Future saved player-card highlights remain personal score and best times only (plus performance metric when separately designed/approved), not full scrim image. No new schema migration, deployment, command registration or scoring policy changes. CI pending.


### ID3c — guarded player eligibility and salary read

ID3b.2 e41373a passed all eight CI workflows. ID3c adds private /queue eligibility [division] using the configured coordinator season, current linked TMID, effective configured division selector, existing canonical player-scope eligibility panel and independent public salary ledger projection. No inferred division, no caller-supplied season/other player, no staff override. Official reviewed-window eligibility and competitive clearance are separate from uncommissioned rolling scrim points preview (qualifying count, required/active/deficit points, pending review, inclusive expiry, next rolloff). No visible/unique classified roster row means official and candidate status unavailable, not ineligible or zero. Salary is effective assigned personal salary, not weekly match/cap snapshot or ELO estimate; unassigned remains null. Private ELO stays hidden (not fetched), no rating/point application, salary writes or eligibility authority changes. Removed the standalone public /player presentation of the coordinator-local PostgreSQL point balance as if canonical; profile points now direct the owner to /queue eligibility. The 0–100 metric remains shelved. Shared adapter reads no R2 evidence, no new migration. Exact season/environment/identity and generation fences, narrow DTO; no reasons, staff identity, other roster or hidden rating exposed. Existing Activity team/player panel and sandbox route lock unchanged. Provisional naming/UX, real client acceptance and canonical active-season configuration remain ID4/IE/IF. CI pending; no deployments, migrations, command registration, queue enablement, or economic policy adoption.


### ID4a — private scrim navigation

ID3c fixture correction 2e14164 is separate; CI validation required for the combined head. ID4a retains existing provisional /queue history [cursor] and /queue card session [map] entry points, adds ephemeral history/card navigation: open any of three sessions, older/newer/latest history, overview and adjacent map occurrence, return to recent history. Discord custom IDs contain only random opaque token and action index, not cursors, actor IDs or session identifiers. Bounded process-local 256-view, five-minute absolute lifetime, single-use controls scoped to current message, configured guild and authenticated linked TMID. Every click resolves current identity and re-reads the participant-authorized backend history/card; no cached result, raw evidence or competitive decision. Current cursor contract unchanged; back stack bounded to 20 pages, older traversal still possible, latest resets. Restart, expired cursor, invalid/stale control or concurrent replay require fresh command; no durable nav state or logs. Updating views clears prior image attachments; render failure uses bounded text. Manual slash options remain fallback, command rename/other contract parity and Activity/Recorder views remain later ID4/IE. Regression tests for token replay, scope, expiry, eviction and message navigation; live Discord acceptance still IF. No deployment, command registration, migration, queue enablement, source commissioning or policy changes.


### ID4b — command consistency and handoff

ID3c corrective commit 2e14164 and ID4a 9bcc2d6 both passed all eight CI workflows. ID4b retains /queue join, retry, leave, status, room, submit, receipt, history, card, eligibility and /checkin, plus existing /player text profile pending ownership selection. No speculative root rename: incompatible Worker/OPS/scrim player manifests remain IG-CLIENT-01a; all registration scripts remain offline only. Descriptions reflect actual commands. Configured guild scope covers all scrim slash/autocomplete/buttons; exact linked identity check also covers lifecycle actions. Unsupported commands ignored; generic error guidance replaces raw exception/log objects. Existing formation mentions retained in configured guilds, actual delivery/latency IE/IF. Session IDs retain 120-character contract; coordinator requests reject dot segments. History/receipt/card display human-readable state labels, unchanged enums. Map-card text matches map team/personal points instead of scrim totals, no-credit footer survives truncation. Source regression tests added; CI pending. Updated gap rows reflect implemented source, not live acceptance. [Current handoff](integration-handoff.md). Activity/Recorder parity and channel configuration next IE after CI. No deployment, migration, registration, queue enablement or scoring changes.


### IE1b.2b — read-only live queue/check-in bridge

IE1b.2a c16431a passed all eight CI workflows. Add opt-in loopback-only Node HTTP listener (127.0.0.1) on scrim coordinator, dedicated 64-lowercase-hex secret separate from write/Discord credentials, fixed POST /internal/v1/player-status, strict scope, body bound, concurrency bound and transport deadlines. Uses existing resolver before/after existing readPlayerSessionStatus PG query, current TMID/Discord binding, compiled queue flag, no writes. Worker GET /api/activity/scrims/live uses existing fresh OAuth league-guild scope, derives identity server-side, fixed configured HTTPS origin with no redirects, separate secret, bounded response, nonce and freshness validation, rechecks identity, strips nonce before returning. No actor identity or raw PG data exposed to UI. My Zenith current queue/check-in panel explicit load/refresh, counts, own check-in and forming/active/submitted status, incomplete and unavailable states distinct from empty; no new mutations. Listener disabled by default, both Worker variables absent by default; TLS ingress/tunnel, isolated network, secret provisioning/rotation, actual host ownership, request rate limits at ingress, live latency and browser acceptance remain commissioning blockers. No listener started remotely, no deployment, migration, registration, queue/source activation or scoring. No sandbox unlock; do not use production credentials for testing. IE2 admin configuration next after CI. Activity direct upload and queue mutation remain deferred pending scoped design; existing Discord controls retained. CI pending.


IE1b.2b transport coverage follow-up: local-only ephemeral port in test harness (runtime env still requires positive configured port), actual loopback HTTP tests for missing/wrong token, method, mismatched league/identity, revoked identity after read and sanitized success. No external ingress or production listener started. CI pending.

### Single-application Discord development queue bridge (source-only)

The existing canonical signed-HTTP Discord Worker is still the command owner; the standalone scrim bot's Gateway command declarations are **not** registered. A separate, optional **read-only**, local-loopback command receiver now exists at `POST /internal/v1/development-command`, under the existing `SCRIM_STATUS_BRIDGE_ENABLED=true` listener, exclusively when `SCRIM_DEVELOPMENT_MAPS_JSON` enables the isolated four-player development queue. Set `SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN` to a unique **64-character lowercase hexadecimal** secret distinct from the ordinary status token, coordinator token and Discord token. All payloads require the current Discord actor, scoped league, UUID request ID, exact action and queue shape. The bot independently re-resolves identity before and after PostgreSQL reads. The endpoint listens on **127.0.0.1**, never directly on a public interface. Only `status` is currently executable; `join`, `leave`, `retry`, and `checkin` return 503 `durable_command_delivery_not_commissioned` until PostgreSQL-backed replay/deduplication and activation recovery are approved and tested.

The canonical Worker has a **non-dispatched** source client at `backend/api/src/testing/development-queue-command-client.js`; to use it in a later approved command route, the **production-mode Discord Worker** must explicitly set `TEST_SCRIM_COMMAND_BRIDGE_ENABLED=true`, a distinct `TEST_SCRIM_COMMAND_BRIDGE_TOKEN` matching the receiver's development token and a reviewed HTTPS `TEST_SCRIM_COMMAND_BRIDGE_ORIGIN` that securely terminates at the loopback proxy. Do **not** assume a public tunnel exists: actual reachability, trust boundary, SSL termination, request rate limits, and authentication must be reviewed. No raw localhost, arbitrary Worker origin, or production status-token reuse is supported. That client is not connected to `/testing` or `/queue` and neither command manifest has been updated or registered; the planned command audit controls future UX. No new Worker secrets have been commissioned, and this feature is disabled by default. Tests: `tests/development-command-protocol.test.ts`, `tests/development-command-bridge.test.ts`, and `scripts/test-development-queue-command-client.mjs`.


## Closed-beta operator start — 2026-12-18 (current, supersedes earlier Gateway/status-only notes)

For the manual-room closed beta the canonical signed Worker owns the league-guild /testing queue subcommands. The coordinator is **headless** in testing: no Discord token, application or gateway login. The durable PG command executor is wired, but both Worker and coordinator mutation switches default false. The operational-state setting is an additional independent gate. Ordinary /queue and /checkin remain disabled/unregistered. Full commissioning and rollback checklist: [docs/commissioning-checklist.md](../../../docs/commissioning-checklist.md).

### Optional local test database (Windows PC or a dedicated test host)
Use the separate `compose.beta.yaml`, not the existing development compose. Its local-only port is 54330; the distinct project, container network and data volume isolate it from any existing MLE/Zenith deployment. The bootstrap DB owner is privileged inside **only this dedicated disposable PostgreSQL instance**, not suitable as a production/shared-database app role. Do not publish PostgreSQL, forward its port, or use a production DATABASE_URL. Keep the fresh password and test credentials locally in environment variables or ignored .env files; verify `git check-ignore .env` before creating any secret-bearing file. Never commit or paste secret values.

Example Bash terminal, only after operator approval:
```bash
cd bot/Zenith/scrim
export ZENITH_BETA_POSTGRES_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
docker compose -f compose.beta.yaml config --quiet
docker compose -f compose.beta.yaml up -d
docker compose -f compose.beta.yaml ps
docker compose -f compose.beta.yaml exec -T postgres psql -U zenith_beta -d zenith_scrim_beta -c 'SELECT current_database(), current_user;'
export DATABASE_URL="postgresql://zenith_beta:${ZENITH_BETA_POSTGRES_PASSWORD}@127.0.0.1:54330/zenith_scrim_beta"
```

Persist the password in a private store if the volume is retained; changing the environment variable after initialization does NOT rotate the database password. Never print resolved Compose config or inspect container environment in shared output. Confirm the above exact database/user and approved host before installing dependencies and running migrations:
```bash
npm install --no-audit --no-fund
npm run db:migrate
docker compose -f compose.beta.yaml exec -T postgres psql -U zenith_beta -d zenith_scrim_beta -c 'SELECT name FROM schema_migrations ORDER BY name;'
npm run build
```
Confirm last applied migration 0099_development_command_receipts.sql. For a remote test DB, use separately verified test-only target credentials and privilege boundaries instead of Compose.

Use existing .env.example and the commissioning checklist for other variables. Populate actual operator-selected map UID, private coordinator and bridge values, testing mode and exact sandbox URL; keep mutation flags false and room sync false. Start via `npm start` after successful build, with no Discord login. The listener binds loopback and in headless testing exposes only the exact development command route; all other routes return 404 even with the ordinary status token. Test the local URL first with a wrong/missing token (401) and wrong path (404); then an authorized status request with the sandbox-linked tester Discord ID and random request UUID. No PG writes for status. Check disabled scrims by default; no competitive credit.

For an approved temporary HTTPS tunnel use only this headless listener (never the database, general status or another service). A temporary Cloudflare Quick Tunnel has no guaranteed uptime, randomly changes URL on restart and is publicly reachable; bearer authentication and the strict route guard remain mandatory. Keep the host awake while testing, do not forward router ports, and do not assume tunnel secrecy is authentication. Verify HTTPS, unauthorized 401, all non-beta paths 404, authorized read-only status, and no redirects before adding the reviewed HTTPS origin to the Worker. Stop the tunnel after testing. Do not start any tunnel without operator approval.

Stop through the coordinator shutdown, close tunnel, then `docker compose -f compose.beta.yaml stop` if local; preserve the volume and evidence. Never use `down -v` or remove the volume as a routine rollback. This is preparation only, not evidence of actual deployment or connection.
