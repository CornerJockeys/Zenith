# S1 initial salary placement (read-only foundation)

New players can receive a candidate placement using staff-reviewed Trackmania.io trophy points and the arithmetic mean of their COTD divisions over an explicitly selected observation window. Zenith does not reuse another league's salary formula, player data or division bands. Trophies are a career signal; COTD is a recent competitive signal. Stronger evidence increases the suggested rating, other things equal.

- The proposed calibration uses monotonic configurable anchor curves: log-point interpolation for trophies and linear interpolation for COTD. The blend, minimum number of unique competitions, time window, freshness limit and largest permitted signal disagreement are explicit; there is no production default.
- Missing or stale evidence, incomplete COTD history, too few competitions, outside-calibration values and material signal disagreement require review. Zero trophy points is different from missing data. The source is staff-attested, not an authenticated provider response.
- The rating range is 0–2000, candidate salary = rating / 10, rounded to the nearest half salary unit through a five-Elo increment. This matches the existing salary storage precision.
- A returning player with any Zenith salary or Elo history cannot receive another external placement candidate. Staff must review existing history; season rollover should use the approved previous season's closing salary rather than re-querying external signals.
- No mutation, automatic assignment, competitive credit, division assignment, cap changes or new network integration. COTD history collection from TM.IO must be separately verified; the production formula requires calibration with representative Zenith data.

## Admin usage

Competition accounting > Initial salary placement. Enter season ID and player TMID, then supply operation JSON and select Load current data. The POST is read-only and requires active league administrator authorization. The registered Trackmania account ID must match the evidence.

Illustrative synthetic policy (not approved production values):

```json
{
  "policy": {
    "method": "zenith_trophy_cotd_v1",
    "cotdWeight": 0.6,
    "minCotdSamples": 5,
    "cotdWindowDays": 90,
    "maxEvidenceAgeDays": 7,
    "maxSignalGap": 600,
    "trophyCurve": [{"points": 0, "rating": 0}, {"points": 10000, "rating": 1000}, {"points": 1000000, "rating": 2000}],
    "cotdCurve": [{"division": 1, "rating": 2000}, {"division": 21, "rating": 1000}, {"division": 100, "rating": 0}]
  },
  "evidence": {
    "source": "tmio_staff_reviewed",
    "accountId": "11111111-2222-3333-4444-555555555555",
    "observedAt": 1800000000,
    "trophyPoints": 10000,
    "cotdWindowComplete": false,
    "cotdEntries": [{"competitionId": "example-1", "playedAt": 1799999000, "division": 21}]
  }
}
```

The example intentionally cannot produce a candidate: incomplete history and too few competitions. Use actual evidence timestamps and real account identifiers. Only one result per unique competition is permitted; staff must verify that the window is complete.

## Next increments

1. Version and approve the calibration; store provenance and reviewed placement before any ledger write. Confirm the official TM.IO fields and history coverage.
2. Seed the season's competition-aware 1v1v1v1 rating from the approved entry salary, not the legacy fixed round-based seed. Use fresh season sample counts and progressively reduced volatility; no artificial forced downward drift.
3. Define verified match rating contribution and the end-of-season reconciliation/finalization policy. Archive the old season, carry the finalized salary into the next season, and reset sample counts without deleting historical results.
4. Display approved ratings and changes on scrim cards and player profiles. Keep existing live mutation and credit gates unchanged until integration and isolation tests pass. Division and cap rules remain configurable and uncommissioned.

## S1 player profiles and rating visibility — follow-up

After the authoritative season rating and salary lifecycle is connected, expose it in three surfaces using a shared, permission-scoped read projection of the same records (not a separate profile ledger).

- **Discord player profile lookup:** league members can request any registered player's public profile by Discord user or TMID, with name autocomplete where supported. Prefer extending the existing /player command family; proposed /player profile. Include identity, current team/division when assigned, official salary, starting and current season Elo, rating change and sample/provisional status, and concise scrim and match summaries. Provide an Activity profile link if supported. Preserve the existing /player show command and its TMID lookup.
- **Activity > Stats > Player profiles:** public competitive information plus season-selectable scrim and match statistics, salary/rating history and placements. Support lookup even when a player is not rostered. Show prior seasons as historical, not as current-season rating samples.
- **Activity > My Zenith:** the signed-in player's own version of the same competitive profile, including initial or carryover placement, current official salary and live Elo, seasonal rating progression and scrim/match summaries. Display the player's own reviewed trophy/COTD evidence summary and sample/freshness status where available. Keep any personal context restricted to its owner and authorized staff.

Visibility boundary: public profiles expose only approved competitive fields. Raw placement evidence, administrative notes, private registration data and unapproved candidates must not appear in public profile lookup or cards. Missing or unassigned values are explicitly labeled, not treated as zero. Never present a live Elo-derived estimate as official roster salary. No rating mutation from profile commands or views; use existing league/environment and actor/subject authorization.

Acceptance criteria: lookup by user or TMID reaches the same canonical player, public and self views agree on approved competitive data, user-only evidence cannot be read via another player's profile, historical season selection cannot mix season samples, and unseeded or uncommissioned ratings render safely. Implement after the seasonal rating ledger and verified result integration; this is a documented follow-up, not an enabled command or deployed UI.

## Season rating opening foundation (staged)

Migration 0127 adds immutable season rating opening policies and per-player seed records. These are separate from the legacy round-based scrim ledger: legacy history is preserved and a legacy fixed-rating seed is rejected only for an explicitly enrolled season. No existing ratings are migrated or reinterpreted.

A league administrator approves one season policy (revision 1) with `expectedRevision: 0`, `placement` containing the full initial-placement calibration, `ffa` containing the existing pairwise scrim policy, `provisionalScrims` (positive integer), `reason` and `confirm: true`. No default calibration or FFA parameters. The policy is immutable because changing the calibration after entry would make comparisons inconsistent; correction/version supersession is a future operation.

For first-ever Zenith placement, select Season rating seed in the Competition admin panel and preview `{expectedPolicyRevision: 1, evidence: ...}`. Copy the returned `evidenceSha256` and `placement.candidate.rating` into `expectedEvidenceSha256` and `expectedRating`, adding a reason and confirmation. The API recomputes the candidate from the stored calibration, validates current actor/season/player and account binding, checks evidence freshness, and compares the preview digest and rating. The reviewed seed, normalized staff-attested evidence and snapshot are retained in D1. A single SQLite statement inserts the seed and official salary revision 1 (salary half units = rating/5). Both commit or neither does. A matching retry is idempotent. Scrim and match samples start at zero, and rating is provisional.

Writes require `SEASON_RATING_OPENING_ENABLED=true` on the Worker (not configured by default). Read and preview operations are admin-only. No route awards competitive credit. This stage does not carry forward preexisting salaries or ratings; any history is blocked pending the season rollover contract. FFA rating event application, match weighting, closing settlement, corrections, and public profile projection remain separate increments. Do not enable the opening write switch before calibration approval and deployment rehearsal.

## Staged FFA rating applications

Migration 0128 adds one immutable rating application per scrim and four participant entries, from a single SQLite statement. The current state view reads the seed or the latest applied entry; each accepted FFA scrim adds exactly one scrim sample, never one sample per round or map. Match samples and official salary are unchanged. Each opponent comparison uses the same pre-scrim rating, and the opening FFA policy's exponential K bonus decays with scrim count. Provisional status uses the approved scrim sample threshold. Admin Competition accounting > Season rating state is a read-only projection; stale correction histories are explicitly withheld.

The proposed accepted FFA placement contract (`zenith.scrim-accepted-ffa-placement.v1`) binds the accepted artifact hash, frozen plan, active validation policy, evidence revision, activation and closure time, and four final positions. The planner is read-only. A future writer reads only the canonical economy source, never a caller-supplied candidate. Database guards enforce competitive context, unique application, exact participants and previous rating/sample state, prevent out-of-order overlapping scrims and block a season when a previously applied source is stale or under correction.

**Not commissioned:** existing FFA registration is development-only; source acceptance and eligibility credit remain uncommissioned. The new unconditional SQL application lock also remains installed, independent of runtime switches. Tests use an isolated synthetic accepted-result fixture and temporarily drop only the new lock in a disposable in-memory database to exercise atomic insertion, rollback and rating progression. No production or testing deployment may remove it yet. Before live use, approve an authoritative accepted FFA artifact adapter (including independent evidence/verification review), explicitly commission competitive FFA, reconcile the legacy accepted-result rating marker with this distinct application ledger, and complete correction/replay and match/season closing policies. No public or scheduled mutation endpoint is exposed.

## FFA recorder observation review boundary

The recorder v3 observation adapter now understands FFA slots A/B/C/D without interpreting them as native Trackmania teams. Per-attempt identity, explicit current-run finish, uninterrupted scoring classification, complete four-player evidence, award continuity and terminal podium observation remain mandatory. An individual-mode podium marker does not require native clan scores. Missing or ambiguous outcomes (including elimination without an explicit DNF) remain unresolved. The recorder plugin itself was not modified.

Two or more distinct participant receipts, representing distinct content hashes, must agree on every calculated scoring fact. This is **corroboration, not verified independence**. The independent staff review additionally requires an active non-participant admin, a closed development FFA session, locked no-credit policy, all receipts archived and parsed, current evidence revision, unchanged reconciliation preview and no correction hold. A digest-bound confirmation with reason and explicit attestations is recorded in immutable migration 0129 and a hash-addressed private R2 artifact. A late receipt or correction makes prior review stale/held, rather than silently updating it. Retrying an identical confirmation is idempotent. The existing legacy scoring workflow is unchanged.

Admin Scrims > FFA observation review provides preview/confirm against the current Activity database and recording bucket. It does not cross the production-to-testing bridge yet; the existing isolated testing bridge must be extended with real reviewer attribution before Northflank development reviews are exposed in the production Activity. The new review route does not accept a caller-provided scoring result. No accepted result, competitive credit, salary or Elo change is generated.

**Authoritative acceptance still blocked.** Recorder observations are not server-authoritative and different hashes do not establish independently captured recordings; room reports do not prove admission. The artifact explicitly records those authority blockers. Before commissioning, validate the rebuilt plugin's actual individual-mode evidence including explicit unfinished time/DNF, approved-room identity and recorder provenance, agree on the independent verification contract, and commission the accepted FFA source plus the competitive registration and rating application guards. No unconditional credit lock was removed.

## Match rating preview (separate stream, no credit)

The match statistics adapter explicitly withholds validated current-run times and finish positions: legacy `bestTime` is not independently proven to be the current run. Until the rebuilt recorder and authoritative match acceptance support those facts, use reported individual round points only as an **unapproved calibration proxy**, not as an official performance measure.

The new read-only opening-baseline preview reads a specific canonical competition event, reuses the existing fully covered historical-roster/lineup and hash-checked receipt statistics path, and rechecks the event after reading the season seeds. It rejects NCP, administrative pushes, held/corrected-in-flight sources, unknown terminal flags, incomplete rounds, missing seeds, and inferred identities. Only the existing 2v2 statistics contract is supported; additional formats need a validated adapter. No caller-provided match facts are accepted by this read path. The mathematical routine compares each participating driver only with opposing drivers in the same scoring round, treats equal reported points as ties, weights comparisons against the same pre-match ratings, averages rather than sums comparisons, and adds one match sample per actual participant (including substitutes who drove). Explicit tuning controls govern K decay, provisional count and expectation scale; ratings remain in 0–2000.

This is not a running history: the read path intentionally uses opening seeds and zero match samples, so it calibrates individual matches against the opening baseline only. A future independently tracked match stream should start from the same opening seed as the scrim stream to avoid scrim volume dominating EOS settlement. No weighting between the two streams, reported-points method, or K values have been approved for live use. No new migration, ledger writes, salary updates, publication hooks, or endpoints are enabled. Before commissioning: validate performance evidence, approve match rating policy and replay/correction ordering, persist the immutable match stream, and define EOS settlement including players without either sample type.

## End-of-season settlement and archive staging

The EOS calculator blends independent season-end scrim and match ratings, not the number of games. A 5000 basis-point scrim weight is the proposed equal blend, not an approved default. The policy explicitly requires minimum samples for each stream and selects whether a genuine one-stream history requires review or uses the available stream. Low nonzero samples require review; complete zero-activity histories retain their opening salary. Missing or stale coverage is never zero activity. Closing salary rounds once to half salary units (five Elo); the proposed next-season opening rating is exactly that closing salary times ten, with both streams initialized to that rating, fresh zero counts and provisional status. Existing weekly and salary history remain unchanged; the old salary insert guard correctly prohibits writes once a season is closed.

Admin Competition accounting > EOS settlement readiness is a GET-only, league-admin-scoped diagnostic: shows whether the old season is closed, cutoff exists, active registrations possess seeds, fixtures have official events, competitive scrims have staged rating applications, and correction holds/stale scrim history exist. Counts are diagnostic, not proof of complete official source coverage. It always reports disabled because neither rating stream can yet be commissioned, the EOS policy is not approved and official archive publishing is not implemented. No closing, seed or salary mutation endpoint exists.

The first archive serializer produces deterministic `player_salaries.csv`, `player_elo.csv` and `manifest.json` from a fully calculated **draft** settlement. CSV columns contain only TMID and numeric settlement data plus fixed method labels; files have SHA-256, exact byte counts and row counts, stable TMID ordering, and a no-publication manifest. A review result cannot produce an archive. No private evidence, Discord identities, raw recordings or application responses enter these files. This serializer has no HTTP endpoint and cannot publish to GitHub or R2.

Remaining EOS release gates: approved match and scrim authority and chronological ledgers; immutable season-wide closing record/revision with correction and complete-participation checks, explicit staff approval, and carryover from that exact final salary (not external reseeding); sanitized complete match, scrim, player, team and standings dataset adapters; hash-checked R2 archive and idempotent GitHub publishing of a finalized revision only. Storage or publishing failure must not cause repeat salary settlement or silently claim an archive succeeded. The draft serializer is not a finalized or complete statistics archive. No auto-close or production mutation was added.

## Immutable closing record and staged archive delivery

Migration 0130 reserves the closing record and append-only delivery receipts. Revision one only: corrections and superseding finalized seasons require a later approved workflow. An **unconditional insert lock** prevents an actual closing record from being created until verified match and FFA rating histories and staff settlement authority are implemented. Necessary SQL checks bind the cutoff, actor, source generation, seeded field, current FFA state and coverage; they are not proof of match-history completeness. No endpoint or scheduled finalization writer is added. The pure closing draft strips all non-contract fields, recomputes settlement, and binds the canonical input and output to SHA-256. Archived history is not modified, and no existing salary or seed write is enabled.

The internal delivery function reads only a stored immutable closing record, verifies both digests, recomputes the settlement, and emits a versioned **salary/Elo-only** CSV bundle with a finalized record reference. Scope is explicit in the manifest; this is not the complete season stats archive. The delivery path is disabled unless production is selected and `SEASON_ARCHIVE_DELIVERY_ENABLED=true`; it has no public or scheduled route. Dedicated `SEASON_ARCHIVE_GITHUB_OWNER`, `SEASON_ARCHIVE_GITHUB_REPO`, `SEASON_ARCHIVE_GITHUB_BRANCH`, and `SEASON_ARCHIVE_GITHUB_TOKEN` must be commissioned for a narrowly scoped repository writer. No live credentials or configuration have been changed.

R2 uses conditional create and byte readback; GitHub uses create-only Contents API writes and byte verification (never sends an existing file SHA to overwrite). Paths are scoped to league, season, closing revision and settlement hash. The manifest is written last at each destination; R2 is verified/receipted before GitHub. Delivery receipts are immutable, bind the exact manifest and destination, and do not alter any rating or salary. A failed or lost response can resume with identical bytes; wrong existing bytes or a changed destination fail closed. A partial GitHub upload may leave files without a manifest and is not considered an archive. This is a multi-file create-only process, not one atomic Git commit. Source generation and holds are rechecked before manifest and receipt; a correction concurrent with external storage cannot be made atomically part of the database transaction. A stale published snapshot must be flagged and superseded by the future correction workflow, not overwritten. The conservative league-wide generation fence can also require review after unrelated config changes.

Offline tests temporarily drop only the closing lock in disposable SQLite, using synthetic match ratings and fake R2/GitHub transports. This tests immutable records, interrupted delivery, no overwrite, lost reply, identity and content checks; it is not production evidence. Remaining: authoritative season settlement writer, actual approved match and scrim statistics adapters, complete versioned archive, correction/supersession and carry-forward persistence, scheduled delivery and real sandbox commissioning.

## Discord archive operations and weekly cadence

The canonical signed Worker has staged staff-server-only `/archive status season:<id>`, `/archive publish season:<id> confirm:true`, and `/archive weekly-status` commands. Actor must have an active linked player record and live league-admin grant; replies are private and suppress mentions. The publish action can only request delivery of an existing, verified immutable EOS closing record; it never finalizes a season or changes ratings or salaries. Command inventory is offline only, under stagedStaffCommands, not registered. `SEASON_ARCHIVE_COMMAND_ENABLED=true` and `SEASON_ARCHIVE_DELIVERY_ENABLED=true` are both needed for publishing; neither has been commissioned.

Migration 0131 adds a persistent per-closing-revision request queue. The existing five-minute Worker schedule processes at most one due request when explicitly enabled, with token-fenced leases, capped retry backoff, at most five attempts and manual retry of failed entries. Completion requires matching immutable R2 and GitHub delivery receipts; a lost lease or upload response does not run a new settlement. No production migration or deployment.

Weekly exports are **not** EOS settlement. Proposed Monday 12:00 America/New_York can be inspected via weekly-status and configured using SEASON_WEEKLY_ARCHIVE_DAY_ET (0 Sunday to 6 Saturday), SEASON_WEEKLY_ARCHIVE_HOUR_ET and SEASON_WEEKLY_ARCHIVE_MINUTE_ET. The local date helper handles daylight saving. Weekly statistics generation, immutable weekly period records and scheduled publication remain uncommissioned; the schedule flag does not execute a weekly export yet. Connect that cadence to the canonical sanitized statistics exporter after its coverage gates are implemented. No additional cron trigger is needed.

## Competitive statistics archive previews

Read-only archive adapters now output per-division, per-stage match CSVs (match outcomes, map outcomes, round/player rows, player/team aggregates, player/team map splits and player/franchise splits, standings and ranked conference standings when configured). They use the existing ready projection job, exact competition-event scope and current generation/watermark; a changed job or calendar rejects the read. Match statistics are explicitly legacy reported/unvalidated, not validated times or performance grades. NCP contributes a match outcome only, not raced maps or player appearances. Unknown measurements are blank; coverage sample counts travel with aggregates.

A separate season-wide reviewed competitive scrim CSV reads the exact current result/evidence/review cache revision, excludes other policies, and retains scrim/player rows without display names, Discord IDs, or raw evidence. It has no verified scoring, division inference, FFA Elo or competitive credit claim. Missing cached review rejects the export. Zero reviewed sources means zero reviewed sources, not zero scrims played.

The manifests include hashes, rows and byte sizes and are always draft/unapproved. They describe cumulative **current** source snapshots, not a historical weekly cutoff reconstruction, full season coverage or approval to publish. Scope is deliberately bounded (200 match events, 500 reviewed scrims, 10,000 rows per file, 2 MB total CSV bytes per bundle); identifiers outside the CSV-safe format reject rather than export unsafe text. The adapters are not connected to command, cron, EOS publication or storage. Next: establish complete season scope/source coverage and immutable period records with retry-safe delivery, then commission weekly and EOS paths independently. Match current-run scoring validation and FFA accepted-result source adapters remain blockers for authoritative competitive performance.

## Weekly capture durability and schedule

Migration 0132 freezes a schedule-date/season plan (policy revision, configured divisions and regular/playoffs/event scopes, plus reviewed competitive scrims), and records immutable per-scope R2 receipts. The existing five-minute Worker cron can capture one pending scope per tick, rotating past stale or unavailable inputs. It runs only on the configured Eastern due date after its due time, defaults off, and requires BOTH `SEASON_WEEKLY_ARCHIVE_ENABLED=true` and the new `SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED=true` in production with isolated test bindings absent. No new cron trigger is needed. The actual observed capture times are preserved independently; this is not a simultaneous league-wide snapshot or a reconstruction of the scheduled instant. Missed scopes remain pending; there is no silent historical backfill. A changed calendar, policy or source may defer capture. Each object uses conditional create, exact readback and content hashes, so lost acknowledgments recover existing bytes instead of replacing them. Objects are stored as bounded internal JSON bundles (CSV files plus manifest) under the weekly-archive-drafts prefix; D1 stores the immutable plan and receipt metadata only. Status can show progress via the already staged private league-admin archive command. No external publishing or new command registration yet. A captured draft still does not assert complete season coverage or authorize competitive credit. Next: verify the complete frozen period and publish its manifest and CSVs with durable destination receipts, then add the manual weekly trigger.

## S1 backlog — player data exports

Add player-facing CSV/JSON downloads to My Zenith and the Statistics profiles/dashboard, plus a private scoped `/stats export` command. Reuse sanitized current and archived statistics, with explicit season, division, stage, mode, scope and data-quality labels. Personal data must be bound to the authenticated player; public player/league statistics may be exported within existing visibility rules, and private team eligibility/usage only through existing team-management authority. No direct database credentials, arbitrary queries, raw recordings, staff notes or applicant data; bounded downloads, caching and pagination rather than whole-database reads. This is queued after the archive lifecycle, not part of the current capture commissioning.
