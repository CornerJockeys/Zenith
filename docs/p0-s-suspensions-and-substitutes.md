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
