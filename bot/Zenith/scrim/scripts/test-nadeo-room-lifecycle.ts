import { TM_SCRIM_ROOM_CONFIG } from '../src/generated/scrim-room.generated.js';

if (!TM_SCRIM_ROOM_CONFIG.enabled || TM_SCRIM_ROOM_CONFIG.clubId <= 0) {
  console.log(
    'Zenith live Nadeo room lifecycle test skipped: canonical Zenith scrim-room settings are not configured.',
  );
  process.exit(0);
}

throw new Error(
  'Zenith live Nadeo room lifecycle validation must be commissioned alongside the canonical Zenith scrim-room configuration.',
);
