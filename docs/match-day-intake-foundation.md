# Zenith match-day intake: foundation (in progress)

This slice is intentionally staged behind a pull request. It does not publish
match results or implement penalty arithmetic.

## Match-day deadline
- Scheduled match start is stored as a UTC epoch timestamp on `matches`.
- The readiness/check-in deadline is scheduled start + **15 minutes** by default.
- The grace period is a league setting, `match.checkin_grace_minutes` (integer 1–120).
- The Worker polls the deadline with the existing five-minute cron. The deadline
  is enforced by the current timestamp (not by cron delivery time), so the
  notification can arrive up to five minutes after the exact deadline.
- A missed deadline does **not** automatically record an NCP.
- Either team may confirm `played` or `not_played`; confirmations are per
  franchise per match schedule revision. Two `played` confirmations change
  the visible status to `awaiting_submissions`.
- A reschedule increments `schedule_version`, so old confirmations and
  reminder markers cannot be mistaken for confirmations of the new time.

## NCP
- Either team's assigned franchise staff may initiate an NCP against either
  participating franchise after the grace deadline.
- Creating a case records the initiating franchise's `accepted` vote. It
  remains **pending** until the *other* franchise's authorized staff explicitly
  accepts or rejects it. League staff/admin status alone cannot impersonate a
  franchise vote.
- A rejection records a rejected case and no penalty event.
- Two distinct accepted franchise votes close the case as `processed`, then
  append one immutable `match_outcome_events` row of type `ncp`.
- The event is a future integration point for standings, usage, and statistics;
  this slice does not invent the calculation or apply those changes yet.
- A processed outcome prevents further schedule negotiations for that match.
- NCP decisions and team confirmations append TMID-backed audit events.
- An administrative dev override/bypass for verifier diagnostics is a **future
  separate, explicitly audited operation**; it does not bypass team NCP consent.

## Discord and Activity
- `/match status`, `/match checkin`, `/match ncp`, and
  `/match ncp-respond` use the same backend functions as the Activity.
- `/match` commands are registered only in Zenith's **league** server.
- The Activity Matches page supports check-in, NCP request, and franchise response.
- Reminders use the configured scheduling channel.
- Endpoints:
  - `GET /api/activity/matches/:id/match-day`
  - `POST /api/activity/matches/:id/checkin`
  - `POST /api/activity/matches/:id/ncp`
  - `POST /api/activity/matches/:id/ncp/respond`

## Replay and room foundations (not live intake yet)
- `match_submission_receipts` deliberately retains every receipt, even if
  file hashes or submitting franchises repeat. Raw JSON evidence will be stored
  in R2 when ingestion is implemented.
- `match_room_assignments` stores which room the backend **expects** a match
  to use; linking to the existing Nadeo room provisioner is next.
- The parser will preserve raw warmup/noncompetitive rounds as evidence, while
  excluding those classifications from official results. Podium snapshots
  supply final-state evidence, not a competitive-participation filter.
- Official replay verification requires independently sourced submissions
  from **both** franchises; any number of receipts from one team counts as
  one team's participation in the quorum.
- No official results will be verified or sent for publication by this slice.
  The parser, comparison verifier, intake API, roster/format adapters,
  downstream stats, and reusable card generator remain separate work.
- The parser must be format-agnostic (1v1/2v2/3v3/4v4/event formats);
  league-specific rules belong in configurable verification adapters.

## Local validation
Run with Node 24:

```sh
node --disable-warning=ExperimentalWarning scripts/validate-beta-operations-migration.mjs
node --disable-warning=ExperimentalWarning scripts/test-match-scheduling.mjs
node --disable-warning=ExperimentalWarning scripts/test-match-day.mjs
npm install --prefix activity && npm run --prefix activity check
```
