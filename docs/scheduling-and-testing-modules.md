# Scheduling and testing modules (S1)
Status: requirements and implementation boundary; not yet commissioned.

## Ownership
Scheduling owns season calendars, draft fixtures, generation constraints/candidates, published match identity, scheduling negotiations and expected room assignments. Keep existing match IDs and consumers compatible. Use backend/api/src/scheduling/ for new domain code and move existing scheduling implementation behind compatible exports when tests permit; Activity Admin Competition owns scheduling views.
Testing owns sandbox lifecycle, test team/roster setup, test-only workflow controls and reset. Use backend/api/src/testing/ and a separate Activity testing section. The existing environment resolver remains the fail-closed entry boundary. Both environments invoke the same scheduling implementation with physically separate D1/R2 bindings. No production roles, schedules, standings, usage, ratings or notifications may be changed by test workflows. Sandbox remains locked until identity and auth are commissioned.

## Manual fixtures
Admin can create/edit a season fixture from week, home/away teams and division/format through scheduled timestamp, expected room name, room number/provider identifiers, and other optional metadata. Preserve missing values as null, never invented placeholders. Draft fixtures may be incomplete; only validated fixtures with season, week and two distinct eligible teams may enter the existing match table. Schedule time and room fields remain optional after publication and can be filled in as the season progresses. Existing match_room_assignments owns provisioned room references; do not make a second competing authoritative room assignment. Distinguish manual expected room number from provider's internal ID. Do not silently overwrite a provisioned or played match; use audited explicit changes, optimistic revision and confirmation where appropriate.
Week editor filters season/week/format, supports manual creation, bulk import preview, edit, cancel and audit. Do not require room provisioning to create a fixture.

## Generation
Inputs: season length, per-team weekly match target/limits, competition format, eligible teams with division/conference memberships, explicit rivalry pairs and count limits, and category selection:
- division only;
- division + same conference outside division;
- division + out of conference (same division where meaningful, or mixed divisions);
- division + conference + out of conference (same division or mixed).
Categories must be derived from explicit season membership; do not infer by team names or format. Clarify whether division means skill/format grouping or geographical subgroup and distinguish format from division. Rivalry is an orthogonal pair label and normally counts toward weekly and category totals, not an extra fixture. Support per-team season minimum/maximum for category counts, repeat-opponent limits and rivalry counts. Weekly targets, byes and home/away balancing explicit. If constraints conflict or search is exhausted, return diagnostics rather than pretend a valid schedule exists. Never auto-publish.
Generate a recommended candidate and allow reroll with a different recorded seed, save named backup candidates, compare, reopen and choose a candidate for publication. Preserve inputs, seed, fixture list, validation and generation version; backup is immutable unless explicitly cloned. Preview shows team/week totals, category totals, rivalries, opponent repeats, home/away balance and byes. Publishing is explicit, audited, idempotent and must not replace existing scheduled/played fixtures. Manual and bulk import use the same validation and publishing boundary.

## Decisions still needed
Whether weekly match targets are per format or overall; rivalry counts per team or per designated pair; whether OOC same-division means matching skill division across conferences; allowed byes and home/away constraints. Defaults in a generator must be visible and editable, not silent competitive policy. The module should support these choices rather than hardcode league structure.

## Acceptance
Incomplete drafts persist and can be resumed; published fixture can exist without time or room. Adding room later preserves match identity and scheduling state. Generate valid schedules for configured combinations, report impossible constraints, reroll, save multiple backups, restore and publish once. Same tester TMID can be on a real franchise and a sandbox team without conflict or production side effects. No new Worker for scheduling. No production deployment from feature branch.
