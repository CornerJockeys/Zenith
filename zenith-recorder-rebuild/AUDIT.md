# v0.0.14 source audit

This candidate is a targeted follow-up to the prior read-only rebuild, not another blank-folder reimplementation. The feedback archive contained all 18 matching source files: 399 individual annotations, 332 identifying C++ container/OOP patterns. Style consistency hit 100% for every file; error handling hit 100% for Account, Delivery, LocalState, Receipts and Recordings. Those are heuristics from the wrong language model, not verified defects. No formatting was deliberately made inconsistent and no error checks were removed to change a detector score.

## Changes

- Manifest: 0.0.14 and siteid 1016; author CornerJockeys. Internal reported version and packager agree. Backend source at the prior main commit explicitly includes 0.0.14 in its compatible versions; deployed version still needs checking.
- Config: native JSON GetType checks instead of serialization used to infer field types. Existing boolean/array/object/string/null semantics are retained. Explicit permissible ID characters replace numeric ASCII ranges. JsonText and ValidId name their role.
- ZenithAPI: isolate request execution from the single logging boundary; early returns distinguish account change, timeout, missing response, body size, invalid JSON and transport failure. Existing paths, methods, headers, account epoch, bearer and JSON log sanitization are preserved. Requests still use the existing Openplanet HTTP calls. No additional endpoint.
- Account: distinguish pairing rejection, invalid response, expiry and renewal failure; preserve the specific failure through cleanup. Confirm numeric response fields before conversion.
- Delivery: validate file size, hash, journal and confirmation persistence separately; avoid hashing the same bytes twice. Distinguish archive receipt mismatch and saved receipt failure instead of overwriting with a generic retry. Preserve consent pinning, 401 renewal, permanent 4xx pause, retry, original receipt and local recording.
- Locations of preference, recording and receipt failures now have a per-record issue message in Recordings/LocalState. Missing, conflicting, malformed or unreadable state fails closed. Remove the redundant local revision path function. Preference revisions still have their original storage schema.
- Receipts: preserve transport/HTTP/invalid response reason during backoff; check numeric and object fields before use. No client-side inference of competitive credit or official results.
- AutoRecord: separate response identity, room/authorization and expiry/account checks; preserve all earlier gates. Sessions, Rooms, Files: explicit number type checks on selected contract fields.
- Game: consolidate the raw-read helpers with their exception/warning boundaries without removing the account/roster comparison or once-per-failure warning. AttemptKey, ScoreKey, RoomMatch and RetireCheckpoint replace ambiguous names. Document the stable recording ID and checkpoint speed tolerance where their purpose is non-obvious.
- Player-facing tone review is isolated in COPY_REVIEW.md for the author. Existing labels were not mass-rewritten; newly specific failure messages are marked for audit too.

## Static verification

18 AngelScript files; 3,431 lines; 211 detected function declarations (previous candidate 3,336 lines, 212 declarations). Explicit failure branches increased line count deliberately; short helper count is not a design target. 16 sources changed, 2 untouched. Local source scan confirmed balanced delimiters, lexical references, unchanged outbound JSON field assignment counts per file, literal event names, HTTP route/method literals and request header names. Only ZenithAPI constructs/sends HTTP. Prior 15 concrete route/method combinations matched the backend source; route definitions were not changed by this revision. No external namespaced API additions except Json::Type and GetType checks. These are lexical checks, not type checking, compilation, runtime equivalence, or proof of coverage.

## Source evidence for API checks

- Native JSON `GetType()` and `Json::Type::Object` and `String`: https://github.com/GreepTheSheep/openplanet-MXRandom/blob/c8e44ed1af701850509eb9153eb0ce835dbf7801/src/Utils/Methods.as and https://github.com/codecat/tm-better-chat/blob/be6b3a7a614dd13c1c5d2d8fd7dbca5afd701d47/src/Emotes.as .
- Native JSON Array, Null, Number, Boolean and `bool(...)` conversion: https://github.com/codecat/tm-better-chat/blob/be6b3a7a614dd13c1c5d2d8fd7dbca5afd701d47/src/Emote.as ; https://github.com/GreepTheSheep/openplanet-MXRandom/blob/c8e44ed1af701850509eb9153eb0ce835dbf7801/src/Utils/DataManager.as ; https://github.com/ezio416/tm-club-manager/blob/959bf7588b21c4dabb057494cabe7b86fc077b93/src/Json.as . This confirms practical usage in source examples, not native runtime compilation here.
- MLFeed reference: https://github.com/XertroV/tm-mlfeed-race-data/blob/manialink-base/MLFeed.autodoc.md . Race data V4 and TeamsMM entry points; matching competition semantics remain unvalidated.
- Existing Trackmania native API calls used by TMLeagueSetup PROD recorder: https://github.com/CornerJockeys/tmleaguesetup/blob/3773c191d1d3bed38bbc334ae069cac5915c6b93/prod-plugin/src/Recorder/ProdRecorder.as . Other native properties, particularly spectate request, room login/name and UID behavior, still require installed-runtime verification. Official Openplanet reference pages were not accessible in the earlier review; a full native signature audit is not claimed.
- Backend at ec35acca246c8cc776f928c6fbe977d15366a384: `backend/api/src/recorder-instance-http.js` (compatible versions, assignment revision, schedule scope), `owned-receipt-status.js` (receipt size, progress revision, asOf), `submission-attribution.js` (scheduleVersion), `recorder-data-http.js`, `testing/recorder-auth.js`, `recorder-intake-http.js`, `recorder-journal-parser.js`. No backend changes or deployment performed.

## Acceptance after owner source audit

1. Compile in Openplanet with both dependencies, and validate native property access on installed versions. Test v0.0.14 pairing and all live request paths against the sandbox. Confirm log codes, timing and errors, and ensure no secret, token or request payload appears in logs.
2. Exercise warmups, scored rounds, finishes, CPs, speed samples, respawns, spectators, map changes, room transitions and gaps. Retain raw evidence; verify official interpretation on backend separately.
3. Stop/save, restart/recover checkpoints, export, and check recording equality. Simulate unreadable, malformed, missing and conflicting local state, response errors, retries and auth expiry. Check consent, paused delivery and re-upload do not change original bytes or create competitive credit.
4. Confirm current backend state for auto-capture and optional presence in approved sandbox rooms. Numeric club/room IDs remain unimplemented; server login is advisory. Automatic archive deletion remains unimplemented.
5. Review COPY_REVIEW.md and disclose the AI-assisted revision accurately. Build production only after personal audit and testing. No publication assurance is claimed.
