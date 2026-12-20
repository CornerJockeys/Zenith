# Season 1 statistics refresh
The Activity statistics views and maintenance are independently disabled by default.
- `ZENITH_STATISTICS_ENABLED=true`: permits the existing league Activity statistics routes; still requires active league membership and scoped leadership for private views.
- `ZENITH_STATISTICS_REFRESH_ENABLED=true`: enables production background refresh and allows prewarming before enabling the views. Requires production control DB, recordings bucket and migration 0122 (which follows 0121).
- The testing Worker does not run this maintenance. No automatic rating, eligibility credit, result publication or authoritative scoring is enabled by either switch.
 
## Cadence and bounded work
The existing five-minute production cron reserves minute zero for its previous hourly tasks, including the reviewed eligibility cache. Every other tick can start/advance at most one match projection page (four events), or finalize one projection, and materialize at most one reviewed scrim session. The match scheduler rotates across configured active or registration-season division/stage scopes. Ready jobs with current inputs and terminal failed jobs are skipped; infrastructure failures retry after exponential cooldown. Corrected reviews bypass the old scrim retry and cache keys. Unknown or stale inputs are not silently shown as complete.
 
Unchanged idle scopes make no refresh writes. No recurring full-table delete/reinsert is performed. Existing global verification generation and event watermark fences are intentionally retained: a league event or configuration change can invalidate multiple match scopes. The work cap limits each invocation but does not eliminate rebuild work for unrelated scopes. Future-effective policy/roster revisions also fence cached jobs, even without a subsequent database write.
 
The initial build can take multiple cron rotations; a ready snapshot requires scanning and finalization. This is a conservative starting budget, not a live-measured throughput guarantee. Monitor D1/R2 and Worker limits during beta before increasing it.
 
## Historical data and intervention
The scrim backfill selects the oldest currently reviewed, uncached competitive/casual result across seasons, skipping blocked, stale, development, accepted-result and cooling sources. It does not generate evidence or competitive credit. Missing/corrupt evidence stays pending until corrected or recovered.
 
Current active and registration season match projections are automatically initialized/refreshed. Closed/archived match scopes are supported via the existing league-admin `/api/activity/admin/competition/projection` GET/status and confirmed POST `start`/`advance` actions; automatic archived-season rebuilds are deliberately deferred to avoid repeatedly scanning the entire historical league after live changes. The existing projection bounds (200 events per scope; 500 KB per result; 500 fixtures) remain. Terminal failure is not automatically retried for unchanged inputs. Use the admin tools after investigating or changing inputs.
 
## Commissioning checklist
1. Apply migrations to the intended database only, after the normal backup/rehearsal.
2. Deploy with both flags false and verify prior functionality.
3. Enable the refresh flag only, inspect job statuses and D1/R2/Worker consumption, including an unchanged tick and a corrected source. Do not interpret an empty league as failure.
4. Enable the display flag for the approved release after the isolation and permissions smoke tests. Shut off refresh independently if maintenance exceeds limits.
5. Record actual beta throughput before revising the page/session budget. No automated cache pruning is commissioned; old projection rows are derived data, not source evidence, and retention requires a separate decision.
