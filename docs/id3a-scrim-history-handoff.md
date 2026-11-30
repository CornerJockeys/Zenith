# ID3a: recent personal scrim history

Baseline: draft PR #25, Recorder 0.0.9 at `917cadf132d093cde0919e63191bac75d873c74a`. All eight workflows passed on that SHA. The folder change is not yet accepted in live Openplanet.

## Completed in this batch

- Added a read-only session history service. It verifies the server-resolved league, environment and currently linked Discord/TMID tuple in the same SQL statement that opens the participant-scoped history. It does not require an owned receipt or grant access to other racers' receipts. Testing stays in `sandbox-weekend`.
- Pages are three sessions, descending by immutable creation time then scrim ID, with explicit five-minute keyset continuation. This is a live read with a fixed time ceiling, not a point-in-time snapshot of lifecycle/review states. A cursor never supplies authorization.
- Session lifecycle, held or stale review, and unconfirmed legacy accepted state are separate. This batch reports no scores, times, ratings, salary or eligibility credit. It does not read R2 or return object keys.
- Added a source-only participant lookup index and a real SQLite regression using the existing intake schema plus synthetic review fixtures. Run `node scripts/test-scrim-player-history.mjs` on Node 24; tested locally. No remote migration, live integration or CI claim for this batch.

## Next

Wire this service into the authenticated scrim coordinator and an ephemeral `/queue history` using the existing resolver, guild scope and coordinator client. Confirm the release command manifest and use the signed caller, never a caller-supplied player ID. Test quick private deferral, empty/continuation/unavailable states, current identity and testing isolation at the actual transport boundary. Run on the full migrated D1 fixture and examine query cost for a long history before commissioning. A participant-filtered index avoids a league-wide scan, but sorting one player's long history can still cost more than the page size.

Then build authorized personal details and settle Activity/Discord parity. No public profile highlights, wider attachment-source acceptance, new R2 access or competitive credit in this batch. Next turn, check the PR head for concurrent work and update the living design docs with the exact implementation and CI result.
