# P0-7 — Scrims, ratings, salaries and eligibility

P0-S core implementation green on fb84b0a; all pending migrations and actual live acceptance remain isolated commissioning work. P0-7 uses the canonical identity, immutable evidence, independent personal restrictions and historical policy framework rather than importing legacy rules.

Proposed batches: 7a identity/admission; 7b evidence reconciliation and accepted result; 7c versioned scrim validity and competitive/casual policy; 7d rating history and idempotent Elo; 7e salary calculation/history; 7f caps and substitute salary treatment; 7g qualifying scrim points and eligibility windows; 7h suspension/reinstatement integration and hourly refresh; 7i player/team panels and scrim deficits/rolloffs; 7j controls/regression. Split if needed. No numeric defaults or automatic production switches until policy selection and acceptance.

7a implementation: see SCRIM-SYSTEM-V1-CHECKLIST.md. Registration/actual race start, queue removal/requeue after denial, authoritative division assignment, room whitelist, cross-database reconciliation, profile card contracts and scrim configuration remain uncommissioned. P0-8 owns audited corrections, P0-9 live room admission, P0-10 isolated acceptance. P0-S open dependencies remain tracked.
