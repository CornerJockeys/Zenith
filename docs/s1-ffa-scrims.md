# S1 four-player free-for-all scrims — foundational checkpoint

Format version: ffa-slot-order-v1. Exactly four distinct players and four independent slots. A/B/C/D are queue identity labels, not teams or native Trackmania colors. Existing slot-order-v1 and official 2v2/3v3 match behavior are unchanged.

The proposed scoring policy ffa_map_placement_v1 is deliberately versioned and opt-in:
- Account for all selected scoring rounds; warmups and podium observations are not scored.
- Rank each map by aggregate reported round points, higher first. Break equal map points by average explicit current-run time across selected rounds.
- Rank the whole scrim by lowest sum of map placements (equal map weight); break equal sums by average explicit run time across selected rounds across the session.
- Exact ties or missing tie-break timing require review. No ranking by player identity, slot, or inferred bestTime.
- DNF treatment is an explicit policy (reported points, zero only, or reject); for time tie-breaks use explicit unfinishedTimeMs plus a configurable penalty of 0–120000ms. This is not a default penalty; no inferred time from cumulative bestTime/checkpoint arrays.
- An Elo preview uses one sample per completed scrim, pairwise actual vs expected score against all three opponents, same pre-scrim snapshot, configurable K decay, bounded 0–2000. It is not a ledger application, does not set salaries, and does not grant credit or eligibility.

The new plan version is admitted only via the isolated testing coordinator when TEST_SCRIM_FFA_ENABLED=true and only with an explicitly bound enabled development policy: teamSize=1, no rating, no eligibility points, scoring method above. The SQL migration independently rejects any competitive/casual FFA plan or incompatible binding. The existing team-only production queue remains untouched. No flags are enabled by this PR.

Remaining before live test:
1. PostgreSQL queue/activation reservation and the side-assignment schema now support four independent slots behind SCRIM_DEVELOPMENT_FFA_ENABLED=true (only testing/sandbox-weekend/development, manual rooms, registered plans). Existing reservations are immutable; a format switch during check-in fails closed. Participant context now displays independent player slots; performance cards still require an FFA-specific projection and recorder evidence. The host reads the versioned dashboard configuration via the authenticated testing Worker; legacy SCRIM_DEVELOPMENT_MAPS_JSON must be removed when FFA is enabled.
2. Extend recorder observations and FFA result/card projections without assuming native team/clan score semantics; the current recorder adapter remains team-only, and legacy recordings are not transformed into finish-time evidence.
3. Versioned admin configuration is wired to the isolated coordinator. Approval of scoring interpretation and penalty is still required before commissioning.
4. Commission authoritative result evidence and salary/Elo policy separately. Never grant credit from this preview.

The supplied historical export contains bestTime, not an explicit per-run finishTimeMs. This is a real evidence gap for tie-breaks; do not substitute bestTime. Use the separate plugin milestone to collect current-run finish/unfinished times.

Do not enable either FFA flag or apply migrations to the live service at this checkpoint. Drain pending check-ins before switching formats. The operator must explicitly configure the corresponding isolated validity policy.

Dashboard commissioning: set TEST_SCRIM_CONFIG_ACTOR_TMID to an explicitly verified active sandbox league administrator (not a production TMID). The production Activity administrator is recorded separately in the audit. After applying D1 migration 0126 to the isolated Worker, save map order and explicit scoring limits in the Scrims tab. Check that the revision becomes effective, then enable the testing Worker FFA flag and replace the legacy Northflank map JSON with SCRIM_DEVELOPMENT_FFA_ENABLED=true. Do not enable mutations until isolated smoke tests pass. A configuration changed before a reserved plan is registered causes registration to fail closed; cancel the unregistered session and requeue. Existing confirmed registrations remain idempotent across policy changes. No production policy changes, automatic rooms or competitive attribution.
