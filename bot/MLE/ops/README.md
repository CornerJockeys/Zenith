# TM League Ops Bot

Operations/staff Discord bot for replay submission handling, manual uploads, verification status, parser/reparse actions, admin commands, backend-facing workflows, and league match room operations.

This directory is intentionally separate from player-facing scrim queue logic. League-specific adapters and configuration belong behind the generic ops workflow rather than in the bot's product identity.

## League match rooms

League match rooms use a plan/review/provision workflow. Planning is deterministic and side-effect free; provisioning is intentionally a separate later step so a plan can be inspected before any Nadeo Club write occurs.

Current lifecycle:

`planned -> reviewed -> provisioning -> ready -> active -> completed -> deactivated`

Exceptional states are `failed` and `fallback`.

The planner consumes neutral match descriptors containing league, stage, round, optional division, resolved teams, and map keys. Playoff rooms are not plannable until both participants are resolved. Duplicate match IDs, missing maps, and room names that exceed league policy fail review rather than reaching the provider.

MLE provider and workflow policy lives in `config/leagues/MLE/match-rooms.json`.

Planned Discord surface:

- `/rooms plan` - generate room plans without provider writes.
- `/rooms review` - display plans, validation failures, and warnings for staff review.
- `/rooms provision` - later provider-backed action; must not bypass successful planning/review.

Provider authentication, Nadeo room creation, join-link polling, persistence, Discord audit logging, and fallback-room handling are deliberately not part of the first planner slice.
