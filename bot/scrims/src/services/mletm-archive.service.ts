// Compatibility shim for pre-generalization imports.
// New code should import from ./league-archive.service.js.
export {
  LeagueArchiveService as MleTmArchiveService,
  leagueArchiveService as mletmArchiveService,
} from './league-archive.service.js';
export type { ScrimArchiveStage } from './league-archive.service.js';
