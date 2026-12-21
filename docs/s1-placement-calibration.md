# S1 placement calibration — private offline operator workflow

**2026-12-21 Central.** The source-level placement formula/seed lifecycle is staged; production calibration is **not approved**. This is a small release-validation aid, not a new player feature, automated import, scheduled task or database report. No representative Zenith calibration cases or final S1 salary bands/caps/cutoff have been furnished in this checkpoint.

## Data feasibility and evidence boundary

Community clients document player trophy points and a paginated player COTD result history with competition ID, timestamp and division:
- [py-tmio trophy reference](https://py-trackmaniaio.readthedocs.io/en/latest/trackmania.trophy.html).
- [py-tmio COTD implementation](https://py-trackmaniaio.readthedocs.io/en/latest/_modules/trackmania/cotd.html).
- [Openplanet TM.IO API usage guidance](https://openplanet.dev/tmio/api) (link located, primary guidance not retrieved in this checkpoint; verify directly before API integration).

This corroborates potential field availability, not current Zenith API access, provider permission, completeness, pagination ordering, missing-value semantics or a guaranteed endpoint contract. The existing `tmio_staff_reviewed` input remains the only accepted source. For S1 use a small manually reviewed, consented/authorized sample rather than expanding automated ingestion. No scraping, bulk lookup, scheduled requests or new Worker/D1 operations. Do not substitute lifetime aggregate COTD average for the selected complete recent window. Capture actual competition IDs, timestamps, valid divisions, trophy points and observed-at timestamps; verify page coverage and that absent values are not zeros. Define explicitly which competitions belong in the window and do not guess an unqualified/absent division. Attest `cotdWindowComplete` only when the history is complete under the proposed policy. Incomplete/stale or inconsistent cases stay in staff review.

## Calibrate candidate policies against a reviewed sample

1. Select diverse independent Zenith examples from the intended competitive population across skill levels, with both frequent and infrequent COTD participants. Avoid cherry-picking easy cases; keep some separate as a holdout check. Have staff assess plausible **Elo bands before seeing the candidate outputs** (using independent competitive assessment, not the same trophy and COTD formula); use ranges rather than fabricated precision.
2. Privately record each case in a local JSON packet; use arbitrary pseudonymous `sampleId` values and actual registered account binding in evidence. Never commit packets, captures, actual IDs, or reports to GitHub. Store/handle reports as staff-only even though they omit raw account IDs, trophy points and competition IDs. Do not paste data into public channels. The `sampleKind` label is operator-attested, not authentication.
3. Propose explicit curves, COTD weight, sample/window/freshness/disagreement parameters in the existing `zenith_trophy_cotd_v1` policy schema. No defaults adopted. Run the audit for each policy using the same cases and reference bands. For different COTD windows, re-review the corresponding complete evidence windows; do not auto-trim and claim completeness.
4. Review all cases including refusals. Compare count in bands, high/low misses, mean absolute distance **outside** bands (Elo units, candidates only), coverage and individual COTD/trophy component scores; reject policies that simply suppress uncertain cases to improve the error metric. Examine low/high skill and sparse-data coverage separately; test the held-out cases before proposing adoption. There is no statistical sufficiency claim, automatic policy selection or approval from a clean report.
5. Approve policy and roster rules separately using the existing admin workflows only after live-isolated rehearsal. The season opening policy is immutable after approval; do not approve synthetic curves just to obtain seeds. Use only approved closing/carry-forward for returning players, with any prior beta/league salary or Elo history sent to staff review.

## Command and input contract

Run from the repository locally; no database, provider credentials or network are used:

```bash
umask 077
node scripts/audit-s1-placement-calibration.mjs /path/to/private-calibration.json > /path/to/private-report.json
```

The packet has exactly `schema`, `sampleKind` (`synthetic` or `staff_reviewed`), `asOf` (Unix seconds), `policy`, and `samples` (1–250 distinct subjects). Each sample contains `sampleId`, inclusive `expectedRatingBand: {min,max}` on the 0–2000 Elo scale, and the existing `evidence` object from [initial placement](s1-season-placement.md). Use one sample per account and unique labels. Here is a runnable, entirely **synthetic** shape example (not a real account, calibration or approved policy):

```json
{
  "schema": "zenith.s1.placement-calibration-input.v1",
  "sampleKind": "synthetic",
  "asOf": 1800000000,
  "policy": {
    "method": "zenith_trophy_cotd_v1",
    "cotdWeight": 0.6,
    "minCotdSamples": 2,
    "cotdWindowDays": 90,
    "maxEvidenceAgeDays": 7,
    "maxSignalGap": 1000,
    "trophyCurve": [{"points":0,"rating":0},{"points":10000,"rating":1000},{"points":1000000,"rating":2000}],
    "cotdCurve": [{"division":1,"rating":2000},{"division":21,"rating":1000},{"division":100,"rating":0}]
  },
  "samples": [{
    "sampleId": "case-1",
    "expectedRatingBand": {"min": 950, "max": 1050},
    "evidence": {
      "source": "tmio_staff_reviewed",
      "accountId": "11111111-2222-3333-4444-555555555555",
      "observedAt": 1800000000,
      "trophyPoints": 10000,
      "cotdWindowComplete": true,
      "cotdEntries": [
        {"competitionId":"synthetic-a","playedAt":1799999900,"division":20},
        {"competitionId":"synthetic-b","playedAt":1799999800,"division":22}
      ]
    }
  }]
}
```

The audit directly calls `previewInitialPlacement`; salary remains rating / 10 after rounding to five Elo (half-salary precision). It reports candidate or review-required per pseudonymous case. It fails the packet rather than silently excluding duplicate accounts, invalid bands or malformed/out-of-window input. Exit 0 means all supplied cases were in-range, NOT approved or sufficiently representative; exit 2 means one or more discrepancies/refusals; exit 1 is invalid/unreadable input. Maximum local JSON size 8 MB. Neither synthetic nor staff-reviewed results can issue seeds, approve calibration or grant competitive credit. Five new audit tests plus four existing placement and three opening/atomic salary tests passed locally; wired into Match-Day CI.

## Roster approval still needed

Use the existing competition policy and voluntary activity service; no new roster workflow. Current source supports 2v2 with three active roster slots per division and the previously agreed one substitute slot per division (configure `rosterManagement.substituteCapacity` accordingly). Voluntary inactive affiliation neither consumes an active slot nor cap, and same-slot restoration preserves usage, requires current personal eligibility, no frozen future lineup and strict cap enforcement. Owner decisions still outstanding:
- S1 division keys and rating/salary placement boundaries; select per-division salary caps using representative three-player roster totals, allowing intended roster composition while not rewarding stacked teams.
- Apply the configured substitute and displaced-person salary treatments (existing options, not yet approved); a substitute slot is not extra automatic cap allowance. Select match-week basis, and cap enforcement for roster transactions.
- Set the activation cutoff in Eastern league time and store the corresponding UTC Unix seconds. Deactivation, no GM/AGM bypass, and same-slot return remain as documented in [roster activity](s1-voluntary-roster-activity.md).
- In an isolated rehearsal, test a cap-compliant and over-cap active roster, one substitute, inactive cap release and same-slot return including an attempted cutoff/frozen-lineup breach. Do not enable `ZENITH_ROSTER_ACTIVITY_ENABLED` or `SEASON_RATING_OPENING_ENABLED` until signed-off results.

No S1 live flags, migration, salary, rating, league policy, remote data or queue state changed. When real sample and policy decisions exist, attach only non-identifying aggregate calibration conclusions and decision provenance to the living design/handover. Continue other Recorder-independent or accepted-evidence work in the meantime; do not spin on unverified third-party access.
