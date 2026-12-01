# Zenith integration handoff — 2026-11-30

Start here after chat rollover. Read [RESTRUCTURE.md](RESTRUCTURE.md), [client roadmap](client-integration-roadmap.md), [IG register](integration-gap-register.md) and relevant subsystem documents. Repo CornerJockeys/Zenith, draft PR #25, branch feature/p0-1-r2-recording-intake. Fetch actual head and eight CI workflows before continuing. Last observed validated checkpoint e02524f3f463df903dc860482b5877aec08592f2 (IE2a, 8/8); IE2b is next. Earlier appended checkpoints are historical.

| Milestone | Status |
|---|---|
| IA shared contracts | CI validated |
| IB Recorder | CI validated; 0.0.9 categorized local folders (917cadf), live acceptance open |
| IC Discord match ops | CI validated, registration locked |
| ID1 lifecycle | CI validated, durable outbox, no automatic rooms |
| ID2 room/recording intake | CI validated (9361fd3) |
| ID3a history | CI validated (ab18da4) |
| ID3b statistics and cards | CI validated (e41373a) |
| ID3c economy read | CI validated (2e14164) |
| ID4a navigation | CI validated (9bcc2d6) |
| ID4b consistency | CI validated |
| IE1a Activity history/card | CI validated |
| IE1b.1 Activity context/receipts | CI validated |
| IE1b.2a match personal receipts | CI validated |
| IE1b.2b live queue/check-in read bridge | CI validated |
| IE2a staged Discord destination editor | CI validated (e02524f) |
| IE2b.1 active route resolver | committed; CI pending |
| IE2b.2 activation, consumers and test controls | next |
| IF isolated commissioning | outstanding |
| IG | maintained every turn |

## Next concrete work

1. Verify head CI; fix failures without weakening security. Reconcile divergent branch before writing.
2. IE2a CI verified; IE2b.1 resolver committed, verify CI before IE2b.2. Loopback-only status bridge source validated; no live listener/ingress/credentials provisioned. Next IE2b validated active routing and explicit test controls. Activity history, receipts and live read panel implemented; queue writes/direct uploads deferred. Keep sandbox routing locked, no direct R2 or private actor identifiers; Recorder parity remains tracked.
3. IE admin: extend existing Discord channel area, validated guild/type/permissions/privacy, audited set/clear/disable/test, durable outbox and ambiguous delivery, guided controls and canonical season/map configuration. IG-CLIENT-01a: actual application/guild/token/transport ownership must be verified, one manifest per scope or separate applications. All three define incompatible player roots. Offline inventories only.
4. IF actual isolated Openplanet compile/runtime, multiplayer/manual room, Discord latency/retry, browser/mobile, R2 readback, parser/source compatibility, corrections; provider authorization only after approval. Track each scenario in IG; CI != live acceptance.

## Preserve user decisions

- Update living design docs and IG EVERY development turn, including additions/removals, deferrals, validation, blockers, current checkpoint and next action. Routine commits allowed; no merge/deploy/remote migration/command registration/queue or provider activation/official scoring unless separately authorized.
- Preserve original raw evidence, warmups and every submission receipt even identical hashes. Private R2 raw/derived, D1 metadata. TMID authoritative, new scrim receipt username snapshot, no Discord ID in new receipt/log/plugin metadata. Discord ID retained for backend authentication; existing legacy contracts need privacy audit. Recorder local Matches/Scrims/Unassigned, stable UUID sidecars and legacy discovery; no automatic relocation/deletion.
- /queue history latest three registered sessions, pagination buttons, /queue card overview/map. Current reviewed candidate only, not official. Future saved player-card highlights show personal score and best times, not full scrim card. Future league-relative 0–100 performance metric shelved; no formula, weights or economic linkage adopted. ELO hidden, salary separate, scrim eligibility preview not official, unknown != zero.
- Real source acceptance, warmup/round normalization IG-MATCH-04a, native whitelist, provider provisioning, economic award and official verification remain gated. Migrations through 0095 committed, remote application not verified. Never infer league rules from MLE or synthetic fixtures.

Continue in normal chat/GitHub (not Work). Read this file, actual PR head and CI; no need to recreate prior discussion.


### IE1a — Activity personal scrim history and cards

ID4b a82d641 passed all eight CI workflows. IE1a adds read-only Activity GET /api/activity/scrims/history (optional X-Zenith-History-Cursor header, no query) and /api/activity/scrims/:id/card. Fresh existing Discord OAuth principal, configured league guild context, current canonical linked TMID derived server-side; no actor/season input, no admin bypass. Reuse readPlayerScrimHistory and readPlayerScrimCard with existing D1/R2 bindings; no direct evidence URLs, no extra scorer, no official credit or rating. Explicit production adapter only; existing sandbox Worker routing lock remains. Existing Activity OAuth verifies user and configured guild ID, not live guild membership; IG-CLIENT-05/IF retain actual auth/membership acceptance. My Zenith league-context registered player section loads on explicit action (no active-season requirement for cross-season history), 3 sessions/page, older/newer/latest and card overview/per-map tables, highlighted own row and missing time coverage. Refresh/reopen reads fresh, stale async responses ignored, old data cleared during requests and on errors, no persistent browser storage. Existing eligibility panel remains unchanged; no public profile highlights, ELO or 0–100 metric. API and environment tests in full migrated fixture; Activity TypeScript CI, actual embedded browser/mobile acceptance outstanding. IE1b remaining player lifecycle/receipt and match dashboard parity audit; IE admin channel routing/configuration later. No remote migration, deployment, registration, queue activation or scoring changes. CI pending.


IE1a corrective checkpoint: Match-Day CI on 85282a3 stopped at duplicate LEAGUE_GUILD_ID import in the expanded regression module. Removed duplicate import; set seeded history timestamp explicitly to avoid clock-dependent fixture ordering; added scoped scrim table styling and visible own-row highlight. No authorization or scoring changes. Corrective CI pending; IE1b follows validation.


### IE1b.1 — Activity scrim context and personal receipts

IE1a correction 59c41e0 passed all eight CI workflows. IE1b.1 adds fresh OAuth, league guild, self TMID read-only Activity context and per-session own receipt list/detail, production adapter only, sandbox remains locked. Shared participant context projected to status, activation, frozen side/maps and non-stale reported room name/status only; no provider IDs, scope hash, credentials or join authority. Latest ten owned receipt IDs ordered by received time/ID, explicit truncation and older ID lookup, no other participants' receipts. Selected receipt uses canonical owner-only status, no body revalidation or raw access. My Zenith history adds Room context and My recordings, refresh and back navigation, stale async responses ignored, old data cleared. No Activity upload, current PG queue/check-in bridge, match dashboard changes, public highlights or rating. Live guild membership and browser/mobile acceptance remain. Next IE1b.2 match dashboard and current lifecycle bridge audit after CI. No migrations, deployment, registration, queue or policy activation. CI pending.


### IE1b.2a — Activity match recording receipts

IE1b.1 f71e485 passed all eight CI workflows. Existing Activity Match-Day already shows bilateral confirmations, submission progress/deadline, canonical result, NCP and pick/ban. Added read-only GET /api/activity/matches/:id/receipts and /:id/receipts/:receiptId via the same fresh OAuth, configured league-guild and current linked TMID boundary as scrim views. Index is latest ten provenance-v1 receipts with exact current TMID and Discord authentication binding; unknown/inaccessible match and no owned receipts intentionally yield identical empty lists. Detail uses canonical readOwnedReceiptStatus, with archive/processing, claim/recorded credit, timing, schedule scope, verification and official result distinct. No raw evidence access, no new credit decision, no other identities. Match card My recordings section uses explicit load, refresh, older ID lookup, stale response guard, safe text DOM. No change to existing match actions. Current live scrim queue/check-in is PostgreSQL coordinator-local (readPlayerSessionStatus), not D1 recording intake. No existing Worker-to-coordinator authenticated read bridge found; do not infer queue/check-in from history, expose PG directly or add an unauthenticated listener. Track IE1b.2b transport/ownership design and implementation as remaining, including authenticated self scope, fresh identity, bounded reads, no writes or activation, deployment/isolated acceptance. No migrations, deployment, command registration, source commissioning, sandbox unlock or policy changes. CI pending.


### IE1b.2b — read-only live queue/check-in bridge

IE1b.2a c16431a passed all eight CI workflows. Add opt-in loopback-only Node HTTP listener (127.0.0.1) on scrim coordinator, dedicated 64-lowercase-hex secret separate from write/Discord credentials, fixed POST /internal/v1/player-status, strict scope, body bound, concurrency bound and transport deadlines. Uses existing resolver before/after existing readPlayerSessionStatus PG query, current TMID/Discord binding, compiled queue flag, no writes. Worker GET /api/activity/scrims/live uses existing fresh OAuth league-guild scope, derives identity server-side, fixed configured HTTPS origin with no redirects, separate secret, bounded response, nonce and freshness validation, rechecks identity, strips nonce before returning. No actor identity or raw PG data exposed to UI. My Zenith current queue/check-in panel explicit load/refresh, counts, own check-in and forming/active/submitted status, incomplete and unavailable states distinct from empty; no new mutations. Listener disabled by default, both Worker variables absent by default; TLS ingress/tunnel, isolated network, secret provisioning/rotation, actual host ownership, request rate limits at ingress, live latency and browser acceptance remain commissioning blockers. No listener started remotely, no deployment, migration, registration, queue/source activation or scoring. No sandbox unlock; do not use production credentials for testing. IE2 admin configuration next after CI. Activity direct upload and queue mutation remain deferred pending scoped design; existing Discord controls retained. CI pending.


IE1b.2b transport coverage follow-up: local-only ephemeral port in test harness (runtime env still requires positive configured port), actual loopback HTTP tests for missing/wrong token, method, mismatched league/identity, revoked identity after read and sanitized success. No external ingress or production listener started. CI pending.


### IE2a — staged operational Discord destination configuration

IE1b.2b afda1f4 passed all eight CI workflows; predecessor 0725365 had seven passes and one cancellation superseded by green head. IE2a extends existing Admin → Discord with a staged editor for five actual Worker routes: scheduling, match-day/check-in, recording reminders, result/correction notices and NCP. All currently inherit existing discord.channel.scheduling. No automatic route change: migration 0095 creates append-only destination draft revisions, not a second active configuration store. Explicit inherit/disabled/assigned choices, confirmation, expected revision CAS, audit actor TMID/time and legacy baseline; assignment validates exact snowflake, configured league guild, ordinary guild text channel, current Worker bot application identity/membership and effective VIEW_CHANNEL/SEND_MESSAGES permissions including role/member overwrites. Draft validation is point-in-time, not delivery authority or proof of live guild membership of admin. Staff/private registration/ticket/transcript routes and standalone scrim dynamic routing remain unmodified pending ownership/privacy validation. No live Discord API requests executed by development, test sends, changes to legacy scheduling setting, notification activation or consumer changes. Current legacy setting remains visible/editable through existing API until next controlled migration; staged editor clearly labels no effect. IE2b will wire validated active routing through existing backend config with revalidation, disable/inherit semantics, no unsafe fallback, outbox delivery audit and explicit test control. IG-CLIENT-01a actual application ownership, IG-CLIENT-04a delivery/privacy and IF live acceptance remain open. No remote migrations, deployment, command registration or scoring changes. CI pending.

### IE2a validated — rollover checkpoint (2026-11-30)

Observed draft PR #25 code checkpoint e02524f3f463df903dc860482b5877aec08592f2 on feature/p0-1-r2-recording-intake: all eight PR workflows completed successfully. IE2a staged destination editor is CI validated, not commissioned. Reviewed IG; IG-CLIENT-04a active routing, test controls and isolated delivery remain open, and IG-CLIENT-01a application/command ownership remains a registration blocker. Next IE2b: validated active routing, explicit test controls, revalidation, safe disable/inherit semantics, audit/outbox reconciliation; preserve sandbox lock and unresolved private/staff routes. Migration 0095 committed, remote application unverified. No runtime changes, live tests, remote migrations, deployment, merge, command registration, notification/queue/provider activation or policy changes in this rollover audit.

### IE2b.1 — read-only active destination resolution foundation (2026-11-30)

IE2a e02524f passed all eight CI workflows. Previous rollover handoff commit ac4e275 reconciled as actual branch head. User reaffirmed mandatory documentation for everything done: design, handoff and IG updated every development turn, including fixes, decisions, deferrals, failed attempts and observed validation; implementation is not done without its documentation. Introduced an unwired shared operational route resolver for the five Worker destinations using internal league_settings revision pointers to immutable 0095 draft rows; no implicit latest-draft activation. Missing pointer inherits, scheduling inherits legacy, other categories inherit effective scheduling (including disable); explicit assigned routes independent; malformed/missing revisions, invalid legacy, mismatched app and failed permission validation fail closed. Re-read route generation after live validation, no stale fallback; race between final read and external POST cannot be eliminated by this helper. Full migrated fixture tests cover staging isolation, explicit revision selection, disabled inheritance, cross-league and sandbox scope, invalid/missing pointers, application mismatch, validation error and route change during validation. Tests written, CI pending; no local execution claimed. No activation API or UI changes, runtime consumers remain unchanged, no new migration, remote writes beyond branch commits, deployment, registration, send, queue/provider or scoring activation. Next IE2b.2 atomic audited activation into canonical league_settings with draft/active CAS and Activity controls only when consumer wiring is ready; wire five actual consumers with revalidation and outbox delivery audit, ambiguity/no replay and explicit neutral test controls; keep private/staff routes and sandbox locked. IG-CLIENT-04a and IG-CLIENT-01a remain open, no live acceptance.
