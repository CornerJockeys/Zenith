# Community Eligibility Card Normalization

These rules apply before either the Openplanet renderer or Discord renderer receives eligibility-card data.

## Identity

- `leagueName` is the reusable league-facing player name.
- `tmName` is the Trackmania display name.
- `playerId` is the stable player identifier chosen by the consuming league/backend contract.
- `accountId` may be supplied when the Trackmania account ID is useful to the consumer, but renderers should not infer identity from display names.
- League-specific compatibility fields such as `mleName` belong in league adapters or source data, not the shared renderer contract.

## Eligibility points

- `null` or missing source values should normalize to `0` before constructing the shared card payload.
- `0` remains `0`.
- negative values are invalid upstream data and must not be silently displayed.
- display format is `<eligibilityPoints>/<eligibilityPointsRequired>`.
- values above the required threshold remain uncapped.
- the league adapter supplies the meaning and label of these points. For MLE, scrim points map to eligibility points and the current threshold is 30.

## Optional primary metric

The shared card may expose one league-defined primary metric through `primaryMetric`.

Examples include salary, rating, seed, or another league-facing value. The shared renderer only displays the supplied label/value and does not calculate the metric. If `primaryMetric` is `null`, the renderer hides that block according to the layout rules.

## Optional staff badge

The shared contract does not define league staff roles. A league may supply a `staffBadge` with a value and optional top/bottom labels, plus an optional `staffStampKey` for presentation assets.

For example, the MLE adapter may map franchise staff into values such as `GM`, `AGM`, or `CAPT` with `FRANCHISE` / `STAFF` labels. Those terms are MLE implementation data, not shared-card semantics.

When the badge is absent, no staff badge is rendered and the remaining top stamps retain their configured positions unless a later layout explicitly defines reflow.

## Status

The card's player-info table contains one `STATUS` row. Eligibility wording is supplied by the normalized payload; the shared renderer does not recalculate eligibility rules.

## Team frame

The player's league/team configuration determines the eligibility-card frame/treatment through `teamFrameKey`. The renderer should not select a generic rarity frame.

## No rarity or tier in V1

Eligibility cards do not currently have rarity or medal/card-tier metadata. Those systems are reserved for the later collectible/career player-card implementation.
