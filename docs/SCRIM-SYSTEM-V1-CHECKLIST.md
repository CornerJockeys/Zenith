# Scrim System V1 Checklist

Status: shelved after foundational room lifecycle proof; resume when beta testers are available or when downstream systems are ready.

## Proven foundation

- [x] Queue service can form scrims from queued players.
- [x] Discord check-in exists and activates a scrim when all required players check in.
- [x] Map selection and room-plan persistence exist.
- [x] PostgreSQL persists queue, scrim, side-assignment, map-plan, room-plan, eligibility/rating event, and outbox state.
- [x] Renewable player-context Nadeo auth works headlessly once seeded.
- [x] GitHub Actions refresh-token rotation/persistence works.
- [x] Safe Nadeo Club room lifecycle is proven on test Club 144574.
- [x] Room create/readback/join/password/edit/deactivate lifecycle is proven.
- [x] Room naming contract for league matches is settled: `{TEAM_A} vs {TEAM_B} {ROUND} {DIV}` with a 20-character maximum.
- [x] Shared room-provisioning package exists and can carry maps, script, settings, region, max players, scalable flag, password flag, and provider IDs.

## Peg #1: competition player whitelist

- [ ] Use Competition-management rooms for competitive scrims rather than treating generic Club rooms as the final competitive path.
- [ ] Prove Nadeo's native Competition whitelist end-to-end using Trackmania account IDs from the queue.
- [ ] Confirm only players registered to the competition/match can join when the Competition whitelist plugin is enabled.
- [ ] Confirm behavior for explicitly allowed spectators/referees/admins.
- [ ] Decide whether a password remains as a second access layer or is unnecessary when the native competition whitelist is active.
- [ ] Define the bot-side mapping from queue participant identity to competition participant/team registration.
- [ ] Keep any Zenith production Club write-protected until the test-club competition path is proven.

## Competitive vs casual room policy

- [ ] Define explicit room policy presets for `competitive` and `casual` scrims.
- [ ] Competitive scrims should use Competition rooms/match servers where practical.
- [ ] Casual scrims may use lighter generic Club rooms if Competition features are unnecessary.
- [ ] Competitive policy must control script/mode, maps, max players, ready settings, whitelist, and match settings.
- [ ] Casual policy must not affect production Elo.
- [ ] Confirm whether passwords are generated, fixed, or omitted per room type.

## Queue players and join delivery

- [ ] Continue using the Discord bot to deliver room information until direct plugin join is available.
- [ ] Deliver join/password information only to players assigned to the popped scrim.
- [x] Persist the room plan/provider assignment with the scrim before live delivery.
- [ ] Add plugin-facing room-assignment API/event later.
- [ ] Add a player-facing plugin `Join` popup once the plugin can receive the assigned room/join data.
- [ ] Ensure plugin join authorization uses canonical Trackmania account identity rather than display names.

## Ready manager / in-room readiness research

- [ ] Test Nadeo Competition Ready Manager behavior with `S_EnableReadyManager`.
- [ ] Test automatic readiness behavior with `S_UseAutoReady` and `S_ReadyStartRatio` as appropriate.
- [ ] Test `S_ReadyMinimumTeamSize` for league-style substitution scenarios.
- [ ] League test case: register 5 players per team for a 3v3 match, place only 3 per team as active/non-spectator players, and verify whether the match can become ready while the remaining registered players spectate.
- [ ] Determine whether Ready Manager validates only player count or also correct team/side assignment.
- [ ] Determine whether a match can start while all required players are present but assigned to the wrong sides.
- [ ] Keep Discord check-in as the availability gate even if Nadeo Ready Manager becomes the in-room start gate.

## Scrim team-generation / rotating lineup research

- [ ] Test whether one Trackmania account can belong to multiple competition teams in the same competition.
- [ ] Re-test prior observation that duplicate player membership across multiple teams may be allowed.
- [ ] Explore per-map lineup teams for scrims, for example:
  - Map 1 Team A: Player A + Player B
  - Map 2 Team A: Player A + Player C
  - Map 3 Team A: Player A + Player D
- [ ] Determine whether per-map lineup changes can be represented cleanly within one competition flow or require distinct competition matches.
- [ ] Determine whether players can be directly assigned to Red/Blue sides independently of competition-team membership.
- [ ] Determine whether server/match-management controls can force player/spectator state and correct side assignment.
- [ ] Prefer direct side assignment if it is reliable enough to avoid unnecessary per-map duplicate teams.

## League-match substitution behavior

- [ ] Treat league matches separately from scrim rotating-lineup logic.
- [ ] Register the full eligible roster/sub pool to the competition team when appropriate.
- [ ] Test whether a team with 5 registered players can satisfy a 3v3 ready condition with only 3 active players.
- [ ] Confirm the remaining registered players can spectate and later substitute without rebuilding the match.
- [ ] Confirm substitutions preserve Competition whitelist access.

## Live Match API verifier source

- [ ] Identify the current Nadeo Live Match / Competition result endpoints and payloads.
- [ ] Record match identifiers required to query the result later.
- [ ] Confirm the API can independently verify basic result facts such as participants, teams/sides, map, score/result, and match status.
- [ ] Use Nadeo's result as one verifier source rather than the only source.
- [ ] Target verifier design:
  - expected match plan
  - recorder/plugin output
  - Nadeo Live Match/Competition result
  - compare and reconcile before accepting a result
- [ ] Define failure/review states when those sources disagree.

## Recorder and result pipeline

- [ ] Finish the match recorder for scrim/league use.
- [ ] Capture granular data required beyond what Nadeo exposes, including player/map performance and any needed respawn/checkpoint data.
- [ ] Define a canonical raw recorder output schema.
- [ ] Define parser output and verifier output schemas.
- [ ] Store raw recorder output in the permanent verifier/archive layer.
- [ ] Preserve enough provenance to trace an accepted result back to room, competition/match, players, maps, and recorder source.

## Elo integration

- [ ] Feed only verified competitive results into the production Elo pipeline.
- [ ] Keep casual scrims excluded from production Elo.
- [ ] Port/reimplement the needed Elo behavior from quarantined legacy/reference code into the canonical architecture rather than coupling V1 back to the legacy bot.
- [ ] Make Elo processing idempotent so one verified match cannot be applied twice.
- [ ] Add manual/admin recovery for verifier or Elo failures.

## Scrim points / eligibility

- [ ] Award configured scrim points only after a scrim satisfies the league's validity rules.
- [ ] Preserve configurable points-per-valid-scrim and required-point threshold.
- [ ] Ensure casual/competitive policy matches the selected league's configured eligibility rules.

## Report card output

- [ ] Feed verified canonical match stats into any commissioned report-card/output system.
- [ ] Make report-card generation tolerate fewer than the normal number of played games/maps.
- [ ] Handle players with zero points on a map without generation failure.
- [ ] Make map sets modular so report cards do not require hard-coded map assumptions.
- [ ] Decide which output artifacts are generated automatically at scrim completion versus league-match completion.

## Persistence status

- [x] Durable PostgreSQL storage exists for queue/scrim/check-in/side/map-plan state.
- [x] Room-provisioning plans, provider IDs, join links, and lifecycle timestamps can be associated with the scrim.
- [x] Bot-domain records reference stable player IDs rather than owning canonical roster/profile data.
- [x] Transactional outbox state exists for downstream API/Discord notifications.
- [ ] Persist Competition and live-match identifiers once the competitive provider path is selected.
- [ ] Persist verifier evidence and accepted canonical result.
- [ ] Persist Elo application state strongly enough to guarantee one accepted result cannot be applied twice.
- [ ] Add reconciliation tooling for ambiguous provider writes or incomplete lifecycle events.

## Beta-test exit criteria

- [ ] Competition whitelist proven with real beta testers.
- [ ] PC/console players can join the generated competitive room reliably.
- [ ] Required players can be assigned to correct teams/sides.
- [ ] Ready Manager behavior is understood and produces a safe match-start gate.
- [ ] Substitution behavior is proven for league-match-style rosters.
- [ ] Scrim rotating-lineup strategy is chosen and proven.
- [ ] Room access can be delivered through Discord; plugin Join popup may remain post-V1 if necessary.
- [ ] Recorder captures a complete test match.
- [ ] Nadeo result and recorder output can be compared by the verifier.
- [ ] One verified competitive scrim can flow through Elo without duplicate processing.
- [ ] One verified result can feed the commissioned output/reporting pipeline.
- [ ] Room/match teardown is reliable and leaves no stale active competition room.

## Explicitly not required before moving on now

The system does not need the remaining items polished before work shifts to other launch-critical systems. The foundational Nadeo auth and room lifecycle are proven, the queue/check-in/map-plan/persistence foundation exists, and the unresolved V1 items above are captured for later beta-driven development.

## P0-7a — Canonical scrim identity and admission checks

Trusted coordinator identity and admission routes reuse the existing scoped bearer credential, never expose moderation reasons, and match stable TMID + Discord identity to the canonical registry. Admission requires active league membership, a configured non-ended registration/active season and no personal scrim-scope moderation restriction. Official-only restrictions and derived match eligibility do not block scrims. No guessed division assignment or Elo/scrim-point policy. The bot composition root always requires a working admission check for queue insertion and individual check-in, then rechecks every participant before activation, including earlier check-ins. A failed all-ready check leaves the session in check-in; retry can resume without another checked-in event. Existing timeout remains the fallback. Internal standalone core tests inject the boundary. Bot identity now uses authenticated canonical payload, not the retired name lookup shape. Dedicated synthetic CI tests use mocked queue/maps rather than enabling disabled production configuration. Registration remains independently protected by S5e; no distributed transaction across Postgres/D1 or live Nadeo admission guarantee. A player suspended while queued may still be selected into check-in but cannot activate a new session through the bot. Profile cards, division assignment rules, actual start/registration coordination and verified results are later batches. No deployment or rule activation.

P0-7b1: closed-session parser dispatch and bounded admin diagnostic reconciliation now implemented; observation-only journals cannot establish scoring. See docs/p0-7-scrim-economy.md. Frozen session plans, accepted result and credit remain pending.

P0-7b2a: prospective immutable D1 plan registration and static side/map/identity diagnostics implemented (0063). Coordinator preactivation integration and approved scoring/acceptance remain pending.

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


### IE1a — Activity personal scrim history and cards

ID4b a82d641 passed all eight CI workflows. IE1a adds read-only Activity GET /api/activity/scrims/history (optional X-Zenith-History-Cursor header, no query) and /api/activity/scrims/:id/card. Fresh existing Discord OAuth principal, configured league guild context, current canonical linked TMID derived server-side; no actor/season input, no admin bypass. Reuse readPlayerScrimHistory and readPlayerScrimCard with existing D1/R2 bindings; no direct evidence URLs, no extra scorer, no official credit or rating. Explicit production adapter only; existing sandbox Worker routing lock remains. Existing Activity OAuth verifies user and configured guild ID, not live guild membership; IG-CLIENT-05/IF retain actual auth/membership acceptance. My Zenith league-context registered player section loads on explicit action (no active-season requirement for cross-season history), 3 sessions/page, older/newer/latest and card overview/per-map tables, highlighted own row and missing time coverage. Refresh/reopen reads fresh, stale async responses ignored, old data cleared during requests and on errors, no persistent browser storage. Existing eligibility panel remains unchanged; no public profile highlights, ELO or 0–100 metric. API and environment tests in full migrated fixture; Activity TypeScript CI, actual embedded browser/mobile acceptance outstanding. IE1b remaining player lifecycle/receipt and match dashboard parity audit; IE admin channel routing/configuration later. No remote migration, deployment, registration, queue activation or scoring changes. CI pending.


### IE1b.1 — Activity scrim context and personal receipts

IE1a correction 59c41e0 passed all eight CI workflows. IE1b.1 adds fresh OAuth, league guild, self TMID read-only Activity context and per-session own receipt list/detail, production adapter only, sandbox remains locked. Shared participant context projected to status, activation, frozen side/maps and non-stale reported room name/status only; no provider IDs, scope hash, credentials or join authority. Latest ten owned receipt IDs ordered by received time/ID, explicit truncation and older ID lookup, no other participants' receipts. Selected receipt uses canonical owner-only status, no body revalidation or raw access. My Zenith history adds Room context and My recordings, refresh and back navigation, stale async responses ignored, old data cleared. No Activity upload, current PG queue/check-in bridge, match dashboard changes, public highlights or rating. Live guild membership and browser/mobile acceptance remain. Next IE1b.2 match dashboard and current lifecycle bridge audit after CI. No migrations, deployment, registration, queue or policy activation. CI pending.


### IE1b.2a — Activity match recording receipts

IE1b.1 f71e485 passed all eight CI workflows. Existing Activity Match-Day already shows bilateral confirmations, submission progress/deadline, canonical result, NCP and pick/ban. Added read-only GET /api/activity/matches/:id/receipts and /:id/receipts/:receiptId via the same fresh OAuth, configured league-guild and current linked TMID boundary as scrim views. Index is latest ten provenance-v1 receipts with exact current TMID and Discord authentication binding; unknown/inaccessible match and no owned receipts intentionally yield identical empty lists. Detail uses canonical readOwnedReceiptStatus, with archive/processing, claim/recorded credit, timing, schedule scope, verification and official result distinct. No raw evidence access, no new credit decision, no other identities. Match card My recordings section uses explicit load, refresh, older ID lookup, stale response guard, safe text DOM. No change to existing match actions. Current live scrim queue/check-in is PostgreSQL coordinator-local (readPlayerSessionStatus), not D1 recording intake. No existing Worker-to-coordinator authenticated read bridge found; do not infer queue/check-in from history, expose PG directly or add an unauthenticated listener. Track IE1b.2b transport/ownership design and implementation as remaining, including authenticated self scope, fresh identity, bounded reads, no writes or activation, deployment/isolated acceptance. No migrations, deployment, command registration, source commissioning, sandbox unlock or policy changes. CI pending.


### IE1b.2b — read-only live queue/check-in bridge

IE1b.2a c16431a passed all eight CI workflows. Add opt-in loopback-only Node HTTP listener (127.0.0.1) on scrim coordinator, dedicated 64-lowercase-hex secret separate from write/Discord credentials, fixed POST /internal/v1/player-status, strict scope, body bound, concurrency bound and transport deadlines. Uses existing resolver before/after existing readPlayerSessionStatus PG query, current TMID/Discord binding, compiled queue flag, no writes. Worker GET /api/activity/scrims/live uses existing fresh OAuth league-guild scope, derives identity server-side, fixed configured HTTPS origin with no redirects, separate secret, bounded response, nonce and freshness validation, rechecks identity, strips nonce before returning. No actor identity or raw PG data exposed to UI. My Zenith current queue/check-in panel explicit load/refresh, counts, own check-in and forming/active/submitted status, incomplete and unavailable states distinct from empty; no new mutations. Listener disabled by default, both Worker variables absent by default; TLS ingress/tunnel, isolated network, secret provisioning/rotation, actual host ownership, request rate limits at ingress, live latency and browser acceptance remain commissioning blockers. No listener started remotely, no deployment, migration, registration, queue/source activation or scoring. No sandbox unlock; do not use production credentials for testing. IE2 admin configuration next after CI. Activity direct upload and queue mutation remain deferred pending scoped design; existing Discord controls retained. CI pending.


### 2026-12-11 — item 5 development completion bridge

At prior head `83ab2fa` all eight workflows passed. Items 5–8 source audit: reusable PG queue/check-in/frozen-plan activation, D1 register/activate/close, participant context/manual upload, immutable receipt archive, closed-session parser, reconciliation and reviewed-candidate card reads exist. Generated queue rules disabled/empty, canonical map catalog empty; no provider activation. Existing sync closes submitted sessions but ordinary commands do not transition active to submitted. Added trusted coordinator-shell `npm run scrim:complete -- SCRIM_ID` preview and explicit `--confirm` for registered, activation-confirmed development-policy sessions only; atomically changes active to submitted and appends scrim.submitted event, retries idempotently, existing RecordingIntakeSync performs fenced closure, no provider writes or award. Operator shell is a temporary baseline, not an approved participant closing policy or ordinary final UX. Added migrated PG integration regression to existing CI test file (preview, unconfirmed activation, wrong league, concurrent completion, fenced closure, no credit); CI pending. Manual expected-room association remains unresolved; current zero-room fence intentionally supports unreported manual rooms and cannot establish expected identity. Need agree ordinary completion authority and canonical map/rule configuration; do not invent values, enable queues or flip testing scope. Recorder observations still not an accepted scoring source; parser/validator work next after lifecycle. Result messages reuse backend read, no full renderer. No live actions; consolidated final acceptance remains mandatory, PR #25 draft.


### 2026-12-11 — item 5 manual room association

Prior completion bridge `b2598d7` passed all eight CI workflows. Source implementation: existing provider assignment history represents actual provisioned-room ownership and teardown; do not fabricate provider transitions or reserve ownership of a reusable manual room. Migration 0113 adds only immutable expected server login/name associated with the confirmed frozen development scrim before first receipt. Existing authenticated coordinator route `/manual-room`, preview-first `npm run scrim:room -- SCRIM_ID SERVER_LOGIN "ROOM NAME" [--confirm]`, current participant/recorder expected-room read and ordinary session discovery reuse existing authorization and reported-only DTO. No provider credentials, native join, automatic binding, competitive credit or automatic room selection enabled. Existing provider room lineage and PG/D1 close fence remain unchanged; the zero-provider fence can close manual sessions because expected room context is separately immutable and cannot be changed after closure. Guard against mixed provider/manual context and overlapping collecting manual sessions on same login; identical retry returns same association, conflicting change refused. Manual room reuse after closure remains possible. Existing room-login automatic candidate lookup deliberately unchanged. Test added to full D1 CI fixture for auth, activation, preview/no writes, repeat/conflict, context, immutable storage and zero-provider closure. CI pending; not deployed or tested live. Remaining item 5: canonical scrim rules/maps and ordinary host/completion UX; no production configuration enabled. Items 6–8 still need recorder scoring acceptance and result delivery. Consolidated acceptance remains mandatory; no live mutations or merge.


### 2026-12-11 — deferred Recorder-assisted room awareness (operator-approved)

Manual room association `4dcb0bd` passed all eight CI workflows. Configuration audit: production generated queue rules/maps disabled/empty; canonical division registry and map pool empty. Approved four-player 2v2 no-credit acceptance format, not approval of competitive map counts, division keys or minimum rounds. Prefer one explicitly configured isolated development queue with actual supplied map UIDs; no MLE data import or production activation. Existing sandbox Worker coordinator routes are not exposed; retain isolation and commission only explicitly scoped access.

**Backlog only, after PR #25 acceptance:** operator wants a configured pool of existing Club rooms, Discord scrim creation/formation telling participants which rooms are available, and an admin view of rooms in use. Reuse Recorder's observed server login/name, active capture and existing opt-in instance-validation request where feasible; future scoped presence reporting outside recordings and observed racing participants (including those without a Recorder) if supported. Compare fresh authenticated room observations to current assigned participants and surface unexpected presence to authorized admins; do not equate a race-feed roster with complete occupancy/spectator enumeration. Reservation state and observed occupancy are distinct; no recent trusted observations means unknown, not empty; expire stale observations, handle disconnects and conflicting signals. Only report configured Zenith rooms; do not track unrelated rooms, expose credentials or imply provider admission/anti-cheat. Availability recommendations should identify reserved/observed occupied/unknown and avoid assigning already reserved rooms; actual occupancy cannot be guaranteed without complete observation or authoritative provider data. Staff view and Discord delivery details, freshness, privacy/retention, reservation/release and fallback policy to be designed when resumed. No Nadeo API/password automation required for this proposed direction. This is not a PR #25 blocker: operator has already submitted current Recorder for Openplanet approval and explicitly does not want new plugin changes/reapproval delaying testing. Preserve submitted plugin source and existing protocol compatibility. Manual room association and operator completion remain sufficient interim development controls. No implementation or activation of deferred room monitoring, pool or admin view now.


### 2026-12-11 — explicit development queue core configuration

Added validated immutable four-player development-queue config with caller-supplied ordered map keys/UIDs/names (1–32 maps, no duplicates, no scoring/credit fields). QueueService accepts explicit configuration, rejects other queue keys before writes, checks four participants before activation, uses supplied ordered maps through existing frozen-plan pipeline, refuses automatic room factory/executor with this config. Default generated production placeholders remain unchanged; core join/retry/check-in now reject zero/unconfigured queue size instead of forming an empty field. Synthetic queue regression tests exercise exact four-player formation, side and map order, rejection of malformed configs and unrelated queues. Deliberately not wired into runtime composition or Discord inventory yet: isolated Worker still blocks coordinator routes, separate scoped test coordinator credential/route and operator-supplied real map UIDs required. No guessed map catalog, division, competitive rules, provider automation, plugin changes or live activation. Next isolated coordinator connectivity and minimal runtime wiring; then parser/validator. CI pending. Deferred room availability remains backlog only.


### 2026-12-11 — map catalog and Recorder allowlist audit

Development queue core `0ef08bf` passed all eight CI workflows. Operator confirms mapping team's final map UID list is pending; no real map IDs supplied yet. Do not block remaining development on catalog population or invent temporary production values. Existing Activity Admin map panel (activity/src/admin.ts) creates league_maps rows by Trackmania map UID/name and assigns/removes season_maps entries with round/order via admin-config.js and authenticated Activity routes. Match-verification-config consumes these assignments. Static backend data maps.json is empty; no live D1 catalog inspection performed. Development queue currently consumes explicitly supplied ordered maps, not Admin season map selection; reuse existing D1 catalog for eventual explicit scrim selection/configuration rather than duplicating map entry UI. Scrim-specific pool/count/rules are not established by match assignments alone. Existing Activity admin room-assignment route is match-scoped, while manual scrim association is coordinator-only. Recorder 0.0.13 InstanceValidation uses local ZR_AutoRoomLogins fallback and backend automatic context for unique ready room login, linked account, compatible device, sandbox-weekend and confirmed scrim activation. Backend resolveRecorderRoom and roomLogin discovery filter still query provider-assignment history only; newly implemented manual scrim context appears in ordinary discovery/participant context but not automatic lookup. This is a backend connectivity gap, not evidence that the submitted plugin needs another release. No global map/room whitelist editor for this Recorder established by inspected code; legacy prod-whitelist.json concerns separate membership access. Preserve submitted plugin and existing protocol, do not implement deferred occupancy monitoring. Next: scoped isolated coordinator connectivity, runtime queue configuration and compatible manual-room lookup; remaining parser/validator/output development may proceed without final map IDs. No runtime changes, live test, migration, deployment or command registration.


### 2026-12-11 — bounded pre-resubmission Recorder interface (operator-approved scope revision)

Operator reports Openplanet has not yet reviewed the pending Recorder submission. Operator now explicitly wants the plugin-side connections for centralized approved rooms/maps, Discord room availability and Admin occupancy view completed before the next submission, to avoid a subsequent plugin approval dependency. This supersedes the earlier instruction to preserve submitted 0.0.13 source unchanged and defer all occupancy work. It does NOT authorize expansion into full downstream room management, actual submission, deployment, command registration, migrations on live resources or activation. Preserve the prior release/compatibility path; decide release/version handling after implementation and tests. Confirm Openplanet replacement/review procedure rather than assume review queue retention.

Deliver a bounded end-to-end Recorder/backend interface before resubmission: authenticated versioned central configuration for approved Zenith room logins and map UIDs from existing Admin/catalog authority; scope/freshness and empty/unavailable behavior; safe local manual/unassigned backup capture; compatible backend automatic association for explicitly approved manual scrim rooms and verified participant/session context; report fresh room presence independently of active recording (explicit opt-in), recording state, observed current map UID, and bounded observed racing-player account identities when genuinely available. Use existing instance validation cadence/transport where feasible, avoid reporting unrelated room/roster data, distinguish unknown/unavailable/incomplete feed from a complete empty list. Keep unexpected map/participant evidence rather than stopping an active capture. Backend owns authorization, roster comparison, reservation state and acceptance; no provider join authority or anti-cheat claims. Persist bounded latest observations with expiry, avoid unnecessary D1 writes and credential/PII exposure, aggregate only scoped room observations. Establish backend read contract for configured rooms, reservations, observed occupied/unknown state, freshness, capture state and unexpected participants (staff only); do not label absence of reports as confirmed empty. No direct plugin-to-Discord or plugin-to-Activity transport. Implement and regression-test the actual producer/consumer connection, not just placeholder fields; include missing/stale/revoked/mismatch/disconnect and legacy client behavior. Validate plugin compilation and targeted actual-runtime evidence before resubmission, no invented native spectator/occupancy coverage. Existing 0.0.13 local whitelist, 15s validation/30s freshness and MLFeed racing observations are reuse candidates; actual completeness remains unverified. Final real maps pending mapping team; use synthetic fixtures, no fake live catalog.

Deferred until after core scrim processing: Discord availability presentation and room recommendations, Admin occupancy dashboard presentation, automated reservation UX/policy beyond current manual association. Design read contracts now so these can be implemented on our side without another Recorder update. Automated Nadeo provisioning/password rotation remains deferred. Sequence: bounded source audit and Recorder/backend contract implementation, regression/compile and necessary targeted runtime checks; operator decides resubmission; resume isolated coordinator/queue wiring, parser, validator and minimal result delivery while external review proceeds. Final PR25 acceptance gates unchanged; most human testing remains consolidated near completion. No plugin code changed by this documentation checkpoint.


### 2026-12-11 — approved hybrid room presence cadence

Operator approves five-minute heartbeat plus event-driven presence updates for the bounded pre-resubmission Recorder interface. Routine presence and centralized whitelist refresh every five minutes; immediate updates on entering/leaving an approved room, capture start/stop and map changes; observed participant-set changes debounced by 15 seconds. Coalesce simultaneous changes and reset heartbeat deadline after a successful state report. Only report configured Zenith rooms; outside approved rooms send no room telemetry except a departure/clear of the preceding approved-room observation. Maintain explicit opt-in, no unrelated room/roster tracking, no complete spectator roster claim. Reuse existing authenticated instance request where practical when presence is due; do not reduce existing 15-second instance validation cadence or 30-second account-validation freshness (ordinary Discord validate and automatic association depend on it). A separate bounded authenticated request is acceptable if required for payload/transport correctness; do not send roster data every 15 seconds. Whitelist refresh and identity/automatic-association authorization are distinct; stale local config never grants backend authority. Preserve manual/unassigned backup capture and unexpected-map evidence. Failed reports remain retryable with bounded backoff/coalescing, not a per-event queue; no replay of old presence as fresh.

Backend stores latest scoped per-device observation, not append-only presence history. Fresh through 6 minutes; stale after 6 through 10 minutes; expired after 10 minutes, no longer current occupancy evidence. Explicit departure clears current device presence; crash/offline handled by expiry. No fresh observations means unknown, never confirmed empty. Reservations independent of presence, stale observations must not release reservation or establish actual occupancy. Existing recorder evidence/receipt retention unchanged. Minimize D1 writes by reporting only when due; assess existing validation writes separately rather than weakening self-check. Illustrative heartbeat-only load 30 players x 3 hours x 12/hour = 1,080 daily reports vs 21,600 at 15-second intervals; excludes state events, instance validation, refresh and other traffic, not a total row-write forecast. Backend read contracts for future Discord and Admin surfaces remain in scope; downstream UI and Nadeo automation deferred. Prior documentation checkpoint db0b52f passed all eight CI workflows; this is a design decision checkpoint, no code, deployment, submission or activation. Next implement approved contract, then compile/regression and targeted runtime checks before operator resubmission.


### 2026-12-11 — Recorder whitelist/presence backend first slice

Migration 0114 introduces explicit room whitelist and map whitelist references to existing league_maps catalog, latest per-device presence (no history). Existing authenticated device transport adds GET /v1/recorder/whitelist and POST /v1/recorder/presence, exact schema, bounded JSON, active linked identity/account, central room approval, clear on departure; write guard for revoked/changed identity. Map mismatch is evidence, not rejected. Admin-authenticated whitelist GET/PUT with audited per-item edit, admin room read and coordinator summary read contract added. Empty whitelist grants nothing. Read projection distinguishes fresh (<=360s), stale (<=600s), unknown; no complete occupancy claim, raw account/device IDs not returned; staff-only observed canonical TMIDs and unexpected-player comparison for known scrim field. Existing 0.0.13 routes unchanged. This is first backend slice only: actual Admin edit UI, plugin producer/cadence, automatic manual-room association, regression tests, expiry cleanup/retention and reservation projection audit outstanding. No runtime changes, real map list pending, no plugin release. CI pending; next validate backend with migrated fixture and correct reservation lifetime handling before plugin wiring.


### Managed room pool checkpoint

An opt-in pool of existing operator-managed rooms can reserve one room per activated scrim. The immutable association and frozen roster remain available to the participant-scoped Discord /queue room view. Pool configuration is league-admin-only via GET/PUT /api/activity/admin/scrim-room-pool. SCRIM_ROOM_POOL_ENABLED defaults off. A full pool leaves activation delivery pending for retry; the coordinator retries room availability after 30 seconds, subject to the worker sweep cadence. Closing the intake session releases the reservation for reuse while preserving history.

This checkpoint does not create rooms, configure access or map rotations, certify physical occupancy, enable production queues, or award competitive credit. Configure dedicated rooms and verify live access, map order, capacity, close/reuse and Discord output in an isolated pilot before enabling production. Replays Enhanced ingestion remains pending a plugin link and a complete real scrim sample.

