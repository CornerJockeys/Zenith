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
