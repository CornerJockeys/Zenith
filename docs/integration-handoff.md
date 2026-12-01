# Zenith integration handoff — 2026-11-30

Start here after chat rollover. Read [RESTRUCTURE.md](RESTRUCTURE.md), [client roadmap](client-integration-roadmap.md), [IG register](integration-gap-register.md) and relevant subsystem documents. Repo CornerJockeys/Zenith, draft PR #25, branch feature/p0-1-r2-recording-intake. Fetch actual head and eight CI workflows before continuing. Last observed validated checkpoint f71e485996684000d1d2a8af460bc87e662749c3 (IE1b.1, 8/8); IE1b.2a committed, CI pending. Earlier appended checkpoints are historical.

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
| IE1b.2a match personal receipts | committed; verify CI |
| IE1b.2b live queue/check-in read bridge | next |
| IF isolated commissioning | outstanding |
| IG | maintained every turn |

## Next concrete work

1. Verify head CI; fix failures without weakening security. Reconcile divergent branch before writing.
2. IE1b.2b design authenticated Worker-to-PG coordinator live queue/check-in read bridge. No existing bridge found. Do not expose PG or fabricate live status from D1. IE1b.2a match receipts now mounted in Matches; check CI. Keep sandbox routing locked, no direct R2 or private actor identifiers; Recorder parity remains tracked.
3. IE admin: extend existing Discord channel area, validated guild/type/permissions/privacy, audited set/clear/disable/test, durable outbox and ambiguous delivery, guided controls and canonical season/map configuration. IG-CLIENT-01a: actual application/guild/token/transport ownership must be verified, one manifest per scope or separate applications. All three define incompatible player roots. Offline inventories only.
4. IF actual isolated Openplanet compile/runtime, multiplayer/manual room, Discord latency/retry, browser/mobile, R2 readback, parser/source compatibility, corrections; provider authorization only after approval. Track each scenario in IG; CI != live acceptance.

## Preserve user decisions

- Update living design docs and IG EVERY development turn, including additions/removals, deferrals, validation, blockers, current checkpoint and next action. Routine commits allowed; no merge/deploy/remote migration/command registration/queue or provider activation/official scoring unless separately authorized.
- Preserve original raw evidence, warmups and every submission receipt even identical hashes. Private R2 raw/derived, D1 metadata. TMID authoritative, new scrim receipt username snapshot, no Discord ID in new receipt/log/plugin metadata. Discord ID retained for backend authentication; existing legacy contracts need privacy audit. Recorder local Matches/Scrims/Unassigned, stable UUID sidecars and legacy discovery; no automatic relocation/deletion.
- /queue history latest three registered sessions, pagination buttons, /queue card overview/map. Current reviewed candidate only, not official. Future saved player-card highlights show personal score and best times, not full scrim card. Future league-relative 0–100 performance metric shelved; no formula, weights or economic linkage adopted. ELO hidden, salary separate, scrim eligibility preview not official, unknown != zero.
- Real source acceptance, warmup/round normalization IG-MATCH-04a, native whitelist, provider provisioning, economic award and official verification remain gated. Migrations through 0094 committed, remote application not verified. Never infer league rules from MLE or synthetic fixtures.

Continue in normal chat/GitHub (not Work). Read this file, actual PR head and CI; no need to recreate prior discussion.


### IE1a — Activity personal scrim history and cards

ID4b a82d641 passed all eight CI workflows. IE1a adds read-only Activity GET /api/activity/scrims/history (optional X-Zenith-History-Cursor header, no query) and /api/activity/scrims/:id/card. Fresh existing Discord OAuth principal, configured league guild context, current canonical linked TMID derived server-side; no actor/season input, no admin bypass. Reuse readPlayerScrimHistory and readPlayerScrimCard with existing D1/R2 bindings; no direct evidence URLs, no extra scorer, no official credit or rating. Explicit production adapter only; existing sandbox Worker routing lock remains. Existing Activity OAuth verifies user and configured guild ID, not live guild membership; IG-CLIENT-05/IF retain actual auth/membership acceptance. My Zenith league-context registered player section loads on explicit action (no active-season requirement for cross-season history), 3 sessions/page, older/newer/latest and card overview/per-map tables, highlighted own row and missing time coverage. Refresh/reopen reads fresh, stale async responses ignored, old data cleared during requests and on errors, no persistent browser storage. Existing eligibility panel remains unchanged; no public profile highlights, ELO or 0–100 metric. API and environment tests in full migrated fixture; Activity TypeScript CI, actual embedded browser/mobile acceptance outstanding. IE1b remaining player lifecycle/receipt and match dashboard parity audit; IE admin channel routing/configuration later. No remote migration, deployment, registration, queue activation or scoring changes. CI pending.


IE1a corrective checkpoint: Match-Day CI on 85282a3 stopped at duplicate LEAGUE_GUILD_ID import in the expanded regression module. Removed duplicate import; set seeded history timestamp explicitly to avoid clock-dependent fixture ordering; added scoped scrim table styling and visible own-row highlight. No authorization or scoring changes. Corrective CI pending; IE1b follows validation.


### IE1b.1 — Activity scrim context and personal receipts

IE1a correction 59c41e0 passed all eight CI workflows. IE1b.1 adds fresh OAuth, league guild, self TMID read-only Activity context and per-session own receipt list/detail, production adapter only, sandbox remains locked. Shared participant context projected to status, activation, frozen side/maps and non-stale reported room name/status only; no provider IDs, scope hash, credentials or join authority. Latest ten owned receipt IDs ordered by received time/ID, explicit truncation and older ID lookup, no other participants' receipts. Selected receipt uses canonical owner-only status, no body revalidation or raw access. My Zenith history adds Room context and My recordings, refresh and back navigation, stale async responses ignored, old data cleared. No Activity upload, current PG queue/check-in bridge, match dashboard changes, public highlights or rating. Live guild membership and browser/mobile acceptance remain. Next IE1b.2 match dashboard and current lifecycle bridge audit after CI. No migrations, deployment, registration, queue or policy activation. CI pending.


### IE1b.2a — Activity match recording receipts

IE1b.1 f71e485 passed all eight CI workflows. Existing Activity Match-Day already shows bilateral confirmations, submission progress/deadline, canonical result, NCP and pick/ban. Added read-only GET /api/activity/matches/:id/receipts and /:id/receipts/:receiptId via the same fresh OAuth, configured league-guild and current linked TMID boundary as scrim views. Index is latest ten provenance-v1 receipts with exact current TMID and Discord authentication binding; unknown/inaccessible match and no owned receipts intentionally yield identical empty lists. Detail uses canonical readOwnedReceiptStatus, with archive/processing, claim/recorded credit, timing, schedule scope, verification and official result distinct. No raw evidence access, no new credit decision, no other identities. Match card My recordings section uses explicit load, refresh, older ID lookup, stale response guard, safe text DOM. No change to existing match actions. Current live scrim queue/check-in is PostgreSQL coordinator-local (readPlayerSessionStatus), not D1 recording intake. No existing Worker-to-coordinator authenticated read bridge found; do not infer queue/check-in from history, expose PG directly or add an unauthenticated listener. Track IE1b.2b transport/ownership design and implementation as remaining, including authenticated self scope, fresh identity, bounded reads, no writes or activation, deployment/isolated acceptance. No migrations, deployment, command registration, source commissioning, sandbox unlock or policy changes. CI pending.
