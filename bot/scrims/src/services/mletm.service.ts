// Compatibility shim for pre-generalization imports.
// New code should import from ./league-api.service.js.
export {
  LeagueApiService as MleTmService,
  leagueApiService as mletmService,
} from './league-api.service.js';
export type {
  LeaguePlayerProfile as MleTmPlayerProfile,
  LeaguePlayerSearchResult as MleTmPlayerSearchResult,
} from './league-api.service.js';
