# TM League Scrims Bot

Player-facing Discord bot for Trackmania league scrim queues, check-in, map selection, match creation, and related queue operations.

This codebase was imported from `Minor-League-Esports/tm-q-bot` and is being adapted to use the TM League backend as the self-sufficient Trackmania data layer. The original upstream README is retained as `UPSTREAM_README.md`.

The current configured league is MLE, so MLE-specific integrations remain valid adapters rather than the bot's product identity.

## Identity direction

Discord ID is the only authoritative Discord identity key. Discord usernames are display-only and must not be used for identity matching.

Player resolution should prefer the configured external league-data source when it is usable, then fall back to the TM League API by Discord ID. The current MLE adapter uses Sprocket/MLEDB for that external source.
