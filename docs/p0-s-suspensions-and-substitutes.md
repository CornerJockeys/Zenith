# P0-S — Suspension and substitute roster system

P0-6 final CI passed. This is an independent milestone before P0-8; no deployment or activation.

## Agreed behavior

- Two independent causes: a known ineligible player is automatically suspended until eligible again; moderation may impose a separate personal suspension. Overlapping restrictions must all clear. Unknown eligibility denies clearance without falsely labeling the player suspended. Moderation restrictions follow TMID, never a slot or franchise.
- Active, substitute and suspended classifications are separate. Suspended players retain affiliation but do not occupy active capacity when the configured relief policy allows it. Substitutes are playable when authorized; do not transfer them into active slots just to play a match.
- Each substitution identifies actual player, substitute assignment, covered active slot, match/schedule revision and optionally map occurrence. **Charge only the covered active slot, once per match**, even if two players share it across maps. Personal performance and participation credit stay with the actual racer, not the replaced player. Partial-playoff credit is a separate policy. No substitute usage balance.
- Roster swaps, if enabled, are atomic and preserve slot identities and effective histories. Temporary coverage does not inherit the covered player's ineligibility; permanent swaps apply the selected inheritance rules. Never use swapping, signing or reclassification to erase a personal suspension or evade a usage rule.
- Expiration/release ends affiliation, not history. No retroactive substitute signings. Postponement must revalidate match authorization, eligibility and expiry; no silent extension or early suspension completion.

## Admin policy contracts to implement (unconfigured until selected)

| Area | Options |
|---|---|
| Substitute capacity | Per division; disabled or explicit count |
| Signing duration | Season, competitive week, match, custom expiration |
| Signing window | Anytime or designated windows |
| Signing restrictions | Cooldowns and transaction limits |
| Leadership | Allowed franchise roles, optional staff approval |
| Movement | Enable/disable active/substitute swaps; cross-division permissions; other-franchise substitution restricted by default pending approval |
| Match coverage | Full active roster allowed or emergency only; match-only or map-boundary changes |
| Eligibility | Separate substitute eligibility requirements; partial participation playoff credit |
| Salary | Substitute salary counted, separate allowance or exempt; suspended salary full/partial/no relief |
| Suspension | Time, match-count or indefinite; official, scrims or both; NCP service rules; capacity relief |
| Reinstatement | Original available slot or staff-reviewed return; permanent vacancy filling permission; configurable grace period when full |
| Weekly/postponed signing | Explicit expiry and exception/reauthorization policy |

No automatic choice for salary relief, mid-match changes, permanent replacement or grace duration. These are configurable design requirements, not implemented controls yet. No rule imports from another league.

## Implementation sequence

S1: personal moderation cases and derived eligibility suspension. S2: active/substitute/suspended roster classification, capacity and historical roster migration. S3: signing, expiry and swaps. S4: match authorization and covered-slot charge accounting; actual player statistics and NCP integration. S5: reinstatement, match-count service, personal restriction enforcement in verifier/scheduling/room and scrim paths. S6: Admin/franchise UI, notifications, regression and isolated acceptance.

## S1 foundation

0048 adds immutable personal moderation issuance and early release records, with time-based [start,end) or indefinite intervals and scope official/scrims/both. Future scheduled issuance is allowed, backdating is not; expiration needs no destructive write. A future case can be cancelled with an audited early release. Existing league-wide Security department members and active league admins are the provisional authorized roles, checked in service and SQL trigger; no scoped franchise/division assignments, no self-issue/lift. Confirm/reason mandatory. Multiple cases overlap independently. Modification is release and new issuance, not edit; a combined atomic replacement action is still needed. A manual release does not clear automatic eligibility restriction. Automatic status is derived from reviewed effective eligibility, so expiration and recovery follow calendar history without persisting duplicate mutable suspension rows. Unknown eligibility is unknown clearance. The current view is roster-scoped for the eligibility component; manual cases are league-person scoped and queryable independently even off roster. No confidential moderation reasons in ordinary status reads; staff-only history is bounded and explicitly truncated. Invalidation of config generation and scheduled verification input revisions is conservative. No UI, Discord command, match-based serving, actual capacity relief, automated notifications, or enforcement in match/scrim paths yet; these require the subsequent batches. No live activation. The combined read is a suspension-only verdict, not complete competitive clearance (usage, playoff, lineup etc remain independent).

## S2 — Separate designation and effective roster occupancy

Season policies now optionally contain rosterManagement with per-division substituteCapacity (null undecided, zero disabled, explicit integer 0–20 as technical bound) and suspensionCapacityRelief (true/false/null). No capacity or relief choice is seeded. The existing active roster limit remains three. The immutable roster revision retains active slots/players in their original fields and optionally contains separate substituteSlots/substitutePlayers. Explicit active and substitute slot keys must be distinct within a franchise/division, and a TMID/account cannot appear twice in the season revision. A substitute does not get an active usage slot. Existing unkeyed historical records remain unkeyed; no fabricated slot assignment or migration/backfill. Initial reviewed administrator roster authoring can establish substitute designations, but is not the eventual signing transaction system.

The internal classified roster view evaluates official-match moderation restrictions and existing active-slot eligibility at a common effective timestamp. Known ineligibility or active moderation suspension classifies a player as suspended, with their designation and franchise retained. With capacity relief enabled, a suspended active player's effective occupancy is vacant while their original slot remains historically designated to that player; with relief disabled the spot remains reserved. Unknown eligibility does not manufacture a suspension or free capacity. Overlapping causes must both clear before the active designation is restored in this derived view. A suspended substitute still occupies its separate substitute capacity provisionally; no substitute relief policy adopted. No substitute-specific eligibility is calculated yet. A clear suspension status is not match authorization. Capacity values are informative and cannot authorize permanent signings. This preserves existing active eligibility/usage lineage through suspension without reassigning the player or creating a new usage epoch.

Ordinary full-roster writes cannot remove or swap previously recorded managed slot designations; proper signing/swapping/reinstatement transactions will own these changes. Existing generic franchise affiliation routes have not been converted to those transactions yet. Managed roster matches fail closed in the existing competition resolver until S4/S5 integrate covered-slot authorization, ledger accounting and suspension enforcement; old unconfigured rosters retain their previous resolver behavior. No additional D1 table/migration required for S2; schema extension uses existing immutable JSON revisions. No policy activation, public route, live deployment or migration. Tests cover separate capacities, duplicate identities/keys, overlap, restoration of designation, historical as-of views, unknowns, and old-verifier guard. S3 next: configurable signing windows, expiry and atomic swaps, including coordination with membership records and season calendar.
