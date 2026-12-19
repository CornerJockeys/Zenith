# P1-1 — Advanced analytics backlog

## Player map report cards (accepted concept)

Two independent grades per player/map, to be designed after verified competitive data is available:

- **Performance grade:** relative to the player's skill division, format (2v2 for current Zenith competition) and map, using scoring, finish placement, race pace, consistency, finish rate and respawn efficiency. Additional validated telemetry may be considered later.
- **Salary-value grade:** actual performance relative to statistically expected performance at comparable salary within the same division/format, not performance divided by salary.

Use match-effective salary snapshots; keep baselines versioned and separated by division, map and format (2v2 only in current scope). Apply sample-size adjustment and provisional status/fallbacks for sparse map history. Avoid treating unknown outcomes as DNFs or missing measurements as zeros. Aggregate across maps, matches, weeks and seasons for scouting and presentation. Keep grading independent of salary/ELO updates initially to avoid circular feedback. Performance and value weights, cutoffs, minimum sample requirements and statistical model remain proposals until real data permits validation.

Dependencies: P0-5 verified evidence, P0-6 statistical data engine, P0-7 rating/salary history. P1-3 player-facing/scouting reports and P1-4 broadcast presentation may consume the grades. This is a backlog entry, not an implemented grading system.
