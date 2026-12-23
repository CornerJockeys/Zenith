# Source audit

- 18 AngelScript files, 3336 lines (previous rewrite: 16 files, 4,422 lines).
- 212 detected function declarations; lexical call/reference scan found no unreferenced function names. Namespace reference and delimiter checks passed. This is not compilation or proof of runtime reachability.
- No previous .as file is byte-identical. The implementation was authored in a fresh directory using the previous rewrite as a read-only contract reference.
- All 15 concrete HTTP route/method combinations match the audited Zenith pairing and data routers on main. No runtime HTTP calls were made. Only ZenithAPI.as constructs or sends HTTP requests; Config.as has the pinned testing/production origins.
- No new namespaced Openplanet/MLFeed symbols compared with the rewrite. The model/payload comparison found one retired diagnostic event, checkpoint_speed_unavailable, replaced by optional_adapter_unavailable with reason checkpoint_speed. Remaining captured event types match.
- Removed non-functional null room/speed placeholders, unused capturedSeason and attribution sidecar schedule field, obsolete legacy ID synthesis, old-format imports, retention countdown, initial empty checkpoint, duplicate config resets and UI-driven duplicate ticks. Official results remain unknown until the backend provides them.
- Credential, journal, consent, receipt, local preference, and HTTP log storage is isolated from the earlier build. Archive deletion is not implemented; verified superseded live checkpoints may be retired, with failures retained for review.

## API evidence

- MLFeed reference: https://github.com/XertroV/tm-mlfeed-race-data ; generated API reference: https://github.com/XertroV/tm-mlfeed-race-data/blob/manialink-base/MLFeed.autodoc.md . Both dependencies, V4 player/waypoint/speed clock data and TeamsMM entry point are documented. TeamsMM is expressly matchmaking information; competition/scrim semantics are still unvalidated.
- Native and supplemental calls retained from the rewritten plugin and the user's TMLeagueSetup PROD recorder: https://github.com/CornerJockeys/tmleaguesetup/blob/3773c191d1d3bed38bbc334ae069cac5915c6b93/prod-plugin/src/Recorder/ProdRecorder.as . PROD uses FindCSmPlayer, ScriptAPI.Speed, PlayerIsRacing, IsFinished, FinishTime, Eliminated, RespawnTimes, NbRespawnsByCp, Rules_StartTime and PointsRepartition. Other native properties (including spectate request and stable native room login/name) remain to be verified against the installed game/dependency version. Openplanet reference pages could not be retrieved in this environment; no claim of a full native signature audit.
- Backend routing contract: backend/api/src/entry.js, recorder-data-http.js, testing/recorder-auth.js. Journal payload contract: backend/api/src/recorder-journal-parser.js. Upload/attribution/receipt contracts: recorder-intake-http.js, submission-attribution.js, owned-receipt-status.js. Only the testing profile is delivered for runtime acceptance.

## Remaining acceptance

Install one recorder only, confirm manifest/dependencies and native compilation, pair with sandbox, validate each HTTP log result and response handling, record warmup and scored rounds in team/FFA rooms, spectate, respawn, change maps, leave/return, finalize, restart and recover checkpoints, export exact JSON, test consent/pause/resume/retry and archive receipt, then inspect backend derivations. Verify no credential or request payload is logged. Test automatic recording and optional presence only in approved sandbox rooms. Numeric club/room IDs are not implemented; current backend validation is still based on server login. No automatic retention deletion will occur.

No runtime acceptance or publication assurance is claimed. Disclose the AI-assisted clean rebuild accurately to reviewers after personal audit.
