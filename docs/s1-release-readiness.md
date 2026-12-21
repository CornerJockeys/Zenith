# Zenith S1 — current release readiness and handover

**S1 release integration checkpoint — 2026-12-21 Central:** [commissioning runbook](s1-release-commissioning.md) consolidates the complete draft stack through #63 (six CI workflows green) into one main-targeted draft release candidate. All four previously omitted focused S1 test suites and the scrim slot-plan suite are wired into cumulative PR CI. The production deployment workflow retains its explicit approved-SHA gate and now forces the owner-held personal export/weekly and EOS archive switches OFF on an eventual S1 deployment. No live deployment, registration, migration, PostgreSQL/D1 writes, queue reactivation or remote flag changes are authorized or claimed. Actual Recorder evidence, placement/salary calibration and approved rating/EOS policies, authoritative applications and correction/replay remain blockers; distinguish source complete from commissioned. See the runbook for dependency order, isolated rehearsal, rollback, read-only inventory, explicit activation gates, and remaining acceptance.

## EOS source coverage increment — 2026-12-21 Central

PR #62 all six CI checks succeeded, unmerged. [EOS coverage and finalization safeguards](s1-eos-coverage.md) adds migration 0138, connects existing admin readiness to both ledger metadata sources, distinguishes bilateral NCP from a missing race application and checks late/cancelled/corrected/incomplete scope; rechecks stored closing against both states and fences delivery/carry-forward. 19 focused local tests pass; full PR checks pending. Metadata-only is never complete authority; neither zero samples nor a clean aggregate may authorize settlement. All credit/finalization locks, export and closed-beta holds unchanged. Next independent milestone: S1 release integration/commissioning preflight; actual evidence, calibration, rating/settlement policy and correction replay still open.

## Match rating integration increment — 2026-12-21 Central

The operator confirmed placement/salary calibration must wait for real samples. PR #61 CI 3/3 successful; draft. [Independent match rating ledger](s1-match-rating-ledger.md) stages D1 migration 0137 alongside the existing independently locked FFA ledger. Shared opponent-pairwise math supports a proposed explicit placement candidate; no accepted source, policy approval or writer. Ten local focused tests passed; PR #62 later completed all six CI workflows successfully. Keep both SQL match locks, FFA and EOS locks in place. Next: EOS coverage/readiness against independent state and source scope without treating uncommissioned zero samples as genuine inactivity; authoritative integrations still depend on Recorder review and approved policy. No deployment or live change.

## Placement calibration progress — 2026-12-21 Central

PR #60 command release audit: all three reported GitHub CI workflows succeeded; unmerged. The [offline placement calibration workflow](s1-placement-calibration.md) is now staged: uses existing preview to compare a bounded, private, reviewed sample against independent expected Elo ranges, explicitly tracks coverage and refusal cases; 12 focused local tests passed and PR #61 CI later completed 3/3 successfully. Third-party client documentation supports potential trophy/COTD field availability, but actual Zenith live access, coverage and production calibration remain unverified. No representative data or approved bands, caps, activation date, substitute/displaced salary treatment yet; keep opening/roster gates OFF. Continue other S1 source work while gathering actual sample and policy decisions; no additional API ingestion.

**2026-12-21 Central.** This is the current source/release checkpoint; older dates and milestone names elsewhere are retained as historical evidence. Read this before acting on a historical commissioning instruction. The [authoritative delivery roadmap](delivery-roadmap.md) still governs scope and the [IG register](integration-gap-register.md) retains the individual acceptance obligations.

## Repository and live boundary

- [PR #25](https://github.com/CornerJockeys/Zenith/pull/25) merged on 2026-12-19. PRs #26–31 are also merged on main (Scrims Admin tab, initial GM dashboard, registration notification/receipt fixes, scoped TMID command patch). Main at audit: `8e8d8cd44add873cce2fdca2e3a2b1dfaee85f10`. Merge is not proof of deployment: the operator reports the Scrims tab is **not** in the running Activity. The active Worker/Activity versions, flags, migration state, Discord manifest and Northflank configuration have not been freshly verified.
- [PR #34](https://github.com/CornerJockeys/Zenith/pull/34) is the unmerged integration branch for #32 scheduling and #33 statistics. Preserve that checkpoint. The subsequent draft stack #36–58 builds on it. Latest verified source head before this audit: [#58](https://github.com/CornerJockeys/Zenith/pull/58), `6fed80bacda361acbe8bd7c2fd897d887fba5148`, 96 commits ahead of main, zero behind; all six reported workflows completed successfully (Backend, Match-Day, League Data Namespace, Generic Internals, Profile Packaging, Personal Statistics). Source validation only; not a full release acceptance or deployment. No migrations, remote configuration, credentials, flags, merge, Discord registration or live queue changes in this checkpoint.
- Stacked migrations (updated for the locked match ledger): D1 0116–0138 and isolated scrim PostgreSQL 0100. Rehearse in isolated environments against approved backups before release; never apply the entire stack to obtain the closed-beta Scrims tab.
- Openplanet is actively reviewing the submitted plugin (operator report). Approval, native compile/runtime, actual four-player evidence and scoring acceptance remain open. Operator explicitly deferred queue reenable/redeployment until after the review. Retain the known closed-beta shutoff; current remote state is unverified. See [closed beta handoff](closed-beta-test-handoff.md).

## Stacked source progress

| Scope | PRs | Status and remaining acceptance |
|---|---|---|
| Team-confirmed availability, tiered captain authority, notifications, conference standings, match/scrim Stats and bounded projection refresh | #32, #33, #34 | Staged; configure divisions and calendar, prewarm and measure refresh, verify privacy, signed authorization, local time, notification and bilateral scheduling behavior. |
| Application age privacy and pseudonymized Google Sheet export; departmental ticket routing and transfers | #36, #37 | Staged; restricted workbook credentials, free-text residual risk/retention, thread/transcript privacy, department assignments and real transfer tests pending. |
| Isolated four-player FFA plan, coordinator slots, frozen admin configuration | #38, #39 | Development-only; no competitive/casual FFA activation. Real room/Recorder, correct current-run timing and DNF/tie policy remain blockers. |
| Reviewed trophy/COTD initial placement; approved opening seed; atomic FFA rating; evidence review and match-rating preview | #40–44, #53 | Partial. No approved production calibration, authoritative match application or FFA acceptance. Review changes fence stale sources. Keep private salary/cap snapshots independent from public seasonal Elo. |
| EOS readiness, locked closing records, delivery queue, scoped stats CSV drafts, weekly capture/publication/retry, successor carry-forward | #45–52 | Staged foundations; complete verified source coverage, settlement policy, finalization authorization, corrected/superseded closing history and live publishing acceptance pending. Closing and rating write locks remain. |
| Voluntary active/inactive roster service and GM/AGM dashboard | #54, #55 | Staged. Requires approved cutoff, salary cap/division rules, same-slot return test and separately configured substitute capacity. Inactive affiliation does not consume active slot/cap; strict frozen-lineup and no override safeguards remain. |
| Seasonal profile, My Zenith snapshot and self history CSV/JSON, private Discord stats export | #56, #57, #58 | Staged; all self exports explicitly held OFF until owner-approved measured usage budget. No broad public or team export surface. Actual Activity download and private Discord attachment smoke tests not performed. |

Meeting requirements remain tracked in [#35](https://github.com/CornerJockeys/Zenith/issues/35). Technical source details are in the s1-* subsystem documents.

## Release command audit (offline)

The canonical Worker owns signed player commands. The legacy OPS and scrim registration scripts remain dry-run only; there is no authorization to bulk PUT roots or switch HTTP/Gateway ownership. Retain current commands and compare an actual, newly captured Worker inventory before deciding what to patch. Staff prefix vs restricted slash/Activity policy remains as approved; do not build a new prefix parsing system mid-S1.

| Scope | Ordinary source inventory | Explicitly staged/held |
|---|---|---|
| League guild | `help`, `player register/show/nickname`, `recorder pair/validate`, `quarantine verify/status`, `team`, `schedule`, `replay submit/status`, `match upcoming/status/pick-ban/pick-ban-act/room/checkin/ncp/ncp-withdraw-vote/ncp-respond`, `testing health/register/pair/validate/queue-status/queue-join/queue-leave/queue-retry/queue-checkin` | `scrim join/leave/status/checkin/retry` (isolated alias only, disabled/unregistered), `stats export` (explicit owner hold) |
| Staff guild | `help`, `player`, `recorder`, `quarantine`, `team`, `schedule`, `testing health/register/pair/validate` | `archive status/publish/weekly-status/weekly-publish` (admin-only, not live; export/publication hold) |
| Global | `launch` | None |

Keep the existing `/player show user` selector and the optional mutually exclusive TMID autocomplete. Prior live staff `/replay` differs from the offline staff inventory: preserve it pending explicit reconciliation. Standalone `/queue` and `/checkin` are not Worker registration targets; legacy scrim-specific room/history/receipt/card/eligibility roots must not be erased or assumed equivalent. Queue progression in the closed beta remains through `/testing queue-*` for Test Team only.

Existing read-only inspector and new offline comparator (no credentials or network calls in comparator):
```bash
# Run only when operator has authorized a fresh read-only live inspection.
# Use the existing securely provisioned ZENITH_DISCORD_INSPECT_TOKEN; never print it.
umask 077
node scripts/inspect-discord-ownership.mjs worker > /tmp/zenith-worker-commands.json
node scripts/audit-s1-discord-inventory.mjs /tmp/zenith-worker-commands.json
```
The comparator validates Worker identity and configured application/HTTP endpoint, reads the canonical dry-run manifest and reports missing expected roots, definition drift, unreviewed permission metadata, unavailable scopes, preserved live-only commands and staged roots in any scope. A shape match still reports `registrationAuthorized:false`; exit 2 is review required, exit 1 is malformed/unverified inventory, exit 0 only means compared shapes matched. No registration or repair path. Ten focused local tests passed (four existing read-only inspector tests and six comparator tests). Full repository CI is required on the resulting PR. A fresh live inventory is deliberately not claimed.

## Explicit owner holds and post-S1 backlog

- Public automatic dataset distribution is [post-S1 issue #59](https://github.com/CornerJockeys/Zenith/issues/59): separate public sanitized data-only repository, current stable CSVs and archives, changed-only bounded publication, coverage manifest, no per-download Worker/D1 access. No public API, database credentials or open-ended polling.
- Personal Activity and Discord exports are complete in source but **do not enable** `ZENITH_PERSONAL_STAT_EXPORT_ENABLED` or `ZENITH_STATS_EXPORT_COMMAND_ENABLED` without explicit owner approval of measured budgets. Also keep weekly/EOS archive publication gates and writer credentials uncommissioned; this hold does not delete or undo staged work. Registration Sheets is separately gated and privacy/budget reviewed. See [personal export](s1-personal-statistics-export.md) and [placement/archive](s1-season-placement.md).
- No queue reactivation, redeployment, new command registration or full staff command overhaul during the Openplanet review. Revisit after official approval/required reviewer fixes and fresh operator confirmation; preserve isolation, no competitive credit, validate all three beta gates before a controlled slot.

## Next development checkpoint

Finish Recorder-independent launch requirements first: review initial placement data feasibility and calibration against representative Zenith evidence, not MLE-derived curves; decide actual divisions/caps and activation cutoff before commissioning the already-built roster service. No invented production parameters. Then complete authoritative competitive FFA/match rating applications from accepted evidence, policy-approved EOS settlement and successor carry-forward. Retain rating and closing locks until those prerequisites pass. Complete release integration, isolated migration/rollback rehearsal, live visibility/authorization, projection load and command diffs before enabling features in stages. Estimates from prior conversation are rough planning only, not time guarantees. Avoid expanding S1 with future analytics, raw data feeds, automated room provisioning or unrelated staff tooling.
