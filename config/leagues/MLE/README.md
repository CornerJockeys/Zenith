# MLE league configuration

This directory contains the static Minor League Esports Trackmania configuration currently represented by hardcoded values elsewhere in the repository.

It intentionally does not duplicate generated MLE data from `backend/data/`. In particular, roster data, player data, map data, Trackmania club IDs, formatted club tags, and records remain owned by their external-data pipelines.

Current files:

- `league.json` — league identity and shared defaults.
- `teams.json` — franchise presentation themes and logo filenames.
- `divisions.json` — division names, aliases, and presentation colors.
- `branding.json` — league logo and shared brand presentation colors.

During migration, these files are the target source of truth while existing PROD, OBS, bot, and Community hardcoded copies are removed one consumer at a time.
