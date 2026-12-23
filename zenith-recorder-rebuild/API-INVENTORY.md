# API inventory — testing rebuild reference

The following ledger is preserved from the earlier source rewrite for native verification; its per-file HTTP notes predate the transport move. In this rebuild, ZenithApi.as owns Net::HttpRequest construction, fixed methods and headers, Start/Finished/ResponseCode/String, capability mutations, timeout and wire Json::Parse. Other modules retain domain validation, not native HTTP. No new API signature has been certified. Runtime and human review remain pending.

# Recorder API inventory — source rewrite pass

2026-12-22. This is an audit worksheet, **not a native compile result**. Installed Openplanet, Trackmania, MLHook and MLFeedRaceData versions are not available in this environment. Official Openplanet reference retrieval failed; the developer's MLFeed README was accessible. A source match establishes an example, not runtime compatibility. Do not accept a file merely because it has been reformatted.

## Evidence and remaining gates

- **D (documented):** [MLFeed developer README](https://github.com/XertroV/tm-mlfeed-race-data#mlfeed-docs), accessed 2026-12-22; V4 race feed and V1 Teams matchmaking interface. The README is not a pinned installed release. Its examples and signatures must be checked against the actual installed release.
- **R (repository example):** [PROD recorder](https://github.com/CornerJockeys/Zenith/blob/2d542a8110591c5b5d3fc89665d513ce0f70f79a/prod-plugin/src/Recorder/ProdRecorder.as) and [PROD whitelist](https://github.com/CornerJockeys/Zenith/blob/2d542a8110591c5b5d3fc89665d513ce0f70f79a/prod-plugin/src/Access/ProdWhitelist.as), exact prior draft SHA. These are examples, not separate proof of native compilation.
- **P (pending):** obtain the installed API/type dump or official reference, confirm exact signature and behavior, then compile and run the real case. [Openplanet manifest reference](https://openplanet.dev/docs/reference/info-toml) and Openplanet runtime reference were inaccessible in this environment. No undocumented signature is promoted to verified solely on a previous generated implementation.
- **B (backend):** the actual pinned handlers and schemas. Review against the route coverage test and HTTP audit; HTTP status does not prove response schema or authority.

| Interface / distinct members | Current evidence | Acceptance requirement |
|---|---|---|
| MLFeed::GetRaceData_V4(), GetTeamsMMData_V1(), PlayerCpInfo_V4, GameTime | D | Confirm exact installed V4/V1 API, handles and clock units. |
| Race feed Map, CPsToFinish, SortedPlayers_Race_Respawns | D | Map match, checkpoint counts, truncated/missing feed and multiplayer coverage. |
| Race feed Rules_StartTime, Rules_EndTime | R | Type and clock semantics, especially FFA and transitions; not official boundary evidence alone. |
| PlayerCpInfo_V4 FindCSmPlayer(), BestTime, CpCount, CpTimes, CurrentLap, CurrentRaceTime, IsLocalPlayer, IsSpawned, LastCpTime, LastRespawnCheckpoint, LastRespawnRaceTime, Login, Name, NbRespawnsRequested, Points, RaceRank, RaceRespawnRank, RoundPoints, SpawnIndex, SpawnStatus, StartTime, TeamNum, TheoreticalRaceTime, TimeLostToRespawnByCp, TimeLostToRespawns, WebServicesUserId, latencyEstimate | D | Confirm declared type, actual current-run identity and timing, no substitution of best time, no placement inference from rank. |
| PlayerCpInfo_V4 IsFinished, FinishTime, PlayerIsRacing, Eliminated, RespawnTimes, NbRespawnsByCp | R | Confirm signatures and trace actual current-run finish and elimination; never infer DNF from elimination, absence or unspawned state. |
| TeamsMM ClanScores, PlayerFinishedRaceUpdate, PlayersFinishedLogins, PointsLimit, PointsRepartition, RankingMode, RoundNumber, RoundWinningClan, StartNewRace, TeamsUnbalanced, WarmUpIsActive | D | README explicitly documents matchmaking Teams; validate actual Competition Tool/FFA feed separately. |
| CTrackMania.LocalPlayerInfo.WebServicesUserId, Network/ServerInfo, RootMap.MapInfo.MapUid, CTrackManiaNetworkServerInfo.ServerLogin/ServerName, CSmPlayer.ScriptAPI and CSmScriptPlayer.Speed | R | Confirm types and handle availability on player and spectator clients. No stable club room ID implied by login/name. |
| GetApp(), CSmArenaClient, CurrentPlayground, Map.IdName, GameTerminals, UISequence_Current, CGamePlaygroundUIConfig::EUISequence::{Playing,EndRound,Podium}, CSmScriptPlayer.RequestsSpectate | P (existing source calls; exact installed signatures pending) | Native compile, spectator and room trace; request is not proved spectator status. |
| Net::HttpRequest, Net::HttpMethod::{Get,Post}, request Url/Method/Headers/Body/Start()/Finished()/ResponseCode()/String() | P native; B routes | Verify actual API, response status/error semantics, timeout, generation change; route templates in HTTP audit. |
| Json::Value/Array/Object/Parse/Write/FromFile/ToFile, indexing, Length, Add, null handling, numeric/string conversions | P native; B journal fixture tests | Validate missing keys, malformed JSON, write/readback, exact bytes, invalid storage handling. |
| IO::File/CreateFolder/Delete/FileExists/FromStorageFolder/IndexFolder/SetClipboard, FileMode::{Read,Write}, ReadToEnd()/Write() | P | Verify directory enumeration/path semantics, write and close, recovery, only verified superseded snapshot deletion (retention cleanup disabled). |
| UI::Begin/Button/End/InputText/InputTextFlags::ReadOnly/MenuItem/PopID/PushID/SameLine/Separator/Text/TextWrapped | P | Native compile and manual panel interaction/clipboard; no speculative UI API. |
| Time::Now/Stamp, Crypto::Sha256, Math::Min, startnew/yield/sleep/tostring/warn/throw | P | Verify exact runtime type/units, timers, hash known vector, coroutine and exception behavior. |
| string Length/Contains/EndsWith/StartsWith/Split/SubStr/ToLower/indexing; array Length/InsertLast/RemoveAt/Resize/SortAsc/indexing; dictionary Get/Set/Delete/DeleteAll/Exists/GetKeys/GetSize | P | Verify AngelScript/Openplanet bundled addon signatures including handles, out refs, and conversions. |
| info.toml [meta] name/author/category/version and [script] dependencies MLHook, MLFeedRaceData | D dependency declaration; P complete manifest schema | Current conservative manifest tests; official field schema and installed dependency versions still to verify. |

The previously used `Dbg_DumpDeclareForVariables` club declaration probe was removed: it did not resolve stable room identity, involved an unnecessary debug API, and had no effect on authorization. New records contain native server login/name only with null club and stable room ID; historical records remain readable. No alternative unverified accessor added.

## Second pass — contract and readability review

- SessionDiscovery / RoomContext: shared match revision and nullable scrim-scope validation; kept the explicit selection and owner/device/account fences. Context requests reject unknown session kinds before sending; no new endpoint.
- RoomPresence: independent room and map whitelist validators, explicit polling/backoff constants, removed a write-only participant snapshot. Consent, approved-room checks, uncertain delivery and state coalescing remain.
- ReceiptTracking: separated saved archive acknowledgment, match credit/progress and scrim review validation; named read-only polling and retry intervals; no new upload or competitive authority.
- Pairing: named renewal, TTL and retry constants; clarified credential read/write and revocation paths without storing or logging new data.
- Checked against the repository's session-discovery, recorder-context-http, recorder-room-presence, owned-receipt-status, recorder-pairing and capability-sessions handlers. No new native API calls were introduced. These changes have not been compiled in Openplanet.

## Third pass — local management and receipt persistence

- RecordingDelivery: separate attribution response validation, consent and receipt restoration, archive acknowledgment validation, retry scheduling and recording UI controls. Re-upload credit is parsed into temporary values rather than mutating the already acknowledged item, including on malformed replies. Response size and saved receipt readback are checked. No new external API or route.
- LocalRecordingManager: independent export, retry and retention-preview paths; verify the source bytes before manual retries and report read/hash failures. Use the existing retry constant. Retention deletion remains disabled pending native filesystem acceptance.

## Operator decision — club/room identification

The desired authoritative assignment key is the observed club ID plus the matching room ID in the same identifier namespace as the manually registered backend assignment. The API activity ID and internal hosted room ID are distinct; do not compare them interchangeably. See [TMLeagueSetup provisioning reference](https://github.com/CornerJockeys/tmleaguesetup/blob/3773c191d1d3bed38bbc334ae069cac5915c6b93/shared/room-provisioning/src/nadeo-room-provisioner.ts#L25-L51). A known mismatched pair is noncompetitive/practice; an unavailable ID is unknown and not treated as positive verification. Server login is optional advisory evidence and a potential additional dedicated-server check, not the intended primary club-room key.

First attempt a bounded native verification of the established BRM declaration technique and supported MLHook interfaces, without inventing room fields or restarting Nadeo provisioning research. The archived Better Room Manager implementation uses `Net_TMGame_DecoImage_ClubId` and resolves a room activity using the club's returned activities; it does not prove directly observed internal room ID. See the verified prior investigation in Recorder REQUIREMENTS (Round 20, 2026-12-12) and [MLHook API](https://github.com/openplanet-nl/mlhook/blob/master/MLHook.autodoc.md). If the supported client interfaces cannot provide sufficient identity in the consolidated test session, evaluate BRM as a dependency only after confirming that the installed version actually exports a consumable identity interface. Do not import or implement speculative API calls or add dependencies just to pass compilation. No change to the current login-based automatic association or whitelist backend is made in this pass; changing them requires a matching backend pair contract and real observed identifiers. Manual local capture remains available; unresolved identity must never grant automatic competitive association or credit.

## Cross-file source review — 2026-12-22

- RaceEvents no longer stores a misleadingly named room ID variable. It explicitly calls the observed and expected values server logins; historical journal keys and `roomIdentifierType: server_login` remain compatible. No club/room pair authorization is introduced.
- CaptureJournal prepares a recording identity before committing open state, and handles checkpoint construction/path errors inside the disk-error boundary. Gameplay capture setup and main-loop failures leave a recoverable stop/save path rather than an unarmed journal without a UI action.
- Instance validation protects its preparation stage with the same failure handler as network/response validation; the redundant local approval forwarding helper is removed in favor of the central whitelist call.
- Supplemental race boundary, team context and podium adapter exceptions create a bounded once-per-capture-per-adapter diagnostic. The parser exposes a warning but grants no official scoring authority. Historical capture hints are reset on malformed optional metadata; directory creation permits already-existing folders and relies on subsequent enumeration or verified writes for acceptance.
- Source/package/route and cross-file lexical checks: 14 passed. Synthetic observation parser: 4 cases passed including bounded optional adapter failure warning. No new external API or dependency, native compile, live backend requests or production deployment.
- Retrying retrieval of the official Openplanet manifest and network reference was unsuccessful. The installed binding and dependency signatures remain **pending**, not presumed correct from lexical or source checks. MLHook's upstream [autodoc](https://github.com/openplanet-nl/mlhook/blob/master/MLHook.autodoc.md) documents Manialink hooks, not direct club/room getters.

## Final naming and formatting pass

Standardized remaining abbreviated local variables in gameplay observations, recording snapshots, attribution, pairing, receipt tracking, discovery and presence. Expanded compact multi-statement branches and normalized spacing/line breaks in the remaining source files. Preserved the existing public symbols, persisted settings, JSON keys, HTTP route templates, literal values and control-flow tokens; a lexical comparison verified that each formatting pass changed only whitespace and the scoped identifier substitutions. This is a source-readability pass, not native semantic proof. Fourteen source/package/route checks and four parser fixture cases pass. External API signatures, native compilation/runtime, the room-ID pair redesign, retention deletion and independent owner review remain pending. No version, backend contract, dependency or deployment change.

## Consolidated native acceptance checklist

Perform on an isolated testing build only. Log a version and exact source commit for each test run; keep raw evidence locally and redact identity/credentials before sharing logs. Use the exact installed Openplanet API dump and MLFeed/MLHook source at the installed versions as the reference for native signatures. Record actual results separately from static checks.

1. **Load/compile:** manifest accepted, dependency versions installed, all source compiles without unknown members/types; resolve or remove unsupported calls instead of adding speculative fallbacks.
2. **HTTP/identity:** enable the opt-in audit; pair, restart, renew, revoke and relink; inspect route templates/status and actual response schema; validate local game account and mismatched account, opt-in and expired context. Neither credentials nor raw URLs/bodies appear in the log.
3. **Room identity:** attempt the documented BRM-inspired native/MLHook approach in a manually created official room, practice room in the same club and a copied room in another club. Compare the same ID namespace across native observation and manually registered expected pair; rejoin and change maps. Timebox; evaluate BRM dependency/export only if needed. Current source still uses exact server login in automatic association. Do not loosen approval or treat unknown as verified.
4. **Capture:** manual, session-selected, approved/unassigned denial, eligible automatic match/scrim, FFA slot labels, observer/spectator, multi-map, warmup, respawn, finish, explicit elimination and missing feed. Check actual raw timing/score/order evidence against known rounds; missing values stay unknown. Full mixed-platform/four-player isolated no-credit acceptance remains mandatory.
5. **Persistence:** stop/retry, plugin reload, process interruption, unavailable folder/disk, missing map, transient loading/login gap and real room exit. Recover verified checkpoints; compare raw bytes/hash, do not overwrite final archives. Retention deletion still disabled pending explicit filesystem acceptance.
6. **Delivery:** explicit yes/no, export exact bytes, saved retry after network/ack loss, account/season/environment fences, immutable UUID re-upload, credit mismatch and malformed receipt; read-only status never creates another submission. Validate parser output and independent opposing-team evidence; ingestion/archival is not result verification.
7. **Owner and reviewer gate:** complete human per-file audit and AI-assistance disclosure; review the manifest and formerly identified InstanceValidation concerns. No production activation, registry resubmission or merge without separate approval.

## File-by-file ledger

Every file below is inventoried, not signed off. Mark source review, exact installed API evidence, native compile and scenario acceptance separately. The first refactor pass covered CaptureJournal, CheckpointSpeed, GameplayCapture, RecordingDelivery, and the prior InstanceValidation / folder / HTTP audit changes. The second pass separated discovery and context validation, whitelist validation, receipt identity and progress checks, and pairing retry/storage logic. Delivery and local management have now received a structural pass as well; final cross-file manual review is not signed off. Verify persisted settings, evidence keys and authorization fences across all changes.

### CaptureJournal.as

- Namespaced: `Crypto::Sha256`, `IO::Delete`, `IO::FileExists`, `IO::FromStorageFolder`, `Json::Array`, `Json::FromFile`, `Json::Object`, `Json::ToFile`, `Json::Value`, `Json::Write`, `Time::Now`, `Time::Stamp`.
- Member calls (includes standard addons): `Add`, `ToLower`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### CheckpointSpeed.as

- Namespaced: `Json::Value`, `MLFeed::PlayerCpInfo_V4`, `Time::Now`.
- Member calls (includes standard addons): `Delete`, `DeleteAll`, `FindCSmPlayer`, `Get`, `InsertLast`, `RemoveAt`, `Resize`, `Set`.
- Native types: `CSmScriptPlayer`.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### GameplayCapture.as

- Namespaced: `CGamePlaygroundUIConfig::EUISequence::EndRound`, `CGamePlaygroundUIConfig::EUISequence::Playing`, `CGamePlaygroundUIConfig::EUISequence::Podium`, `IO::FromStorageFolder`, `IO::SetClipboard`, `Json::Array`, `Json::Object`, `Json::Parse`, `Json::Value`, `Json::Write`, `MLFeed::GameTime`, `MLFeed::GetRaceData_V4`, `MLFeed::GetTeamsMMData_V1`, `MLFeed::PlayerCpInfo_V4`, `Time::Now`, `UI::Begin`, `UI::Button`, `UI::End`, `UI::InputText`, `UI::Text`, `UI::TextWrapped`.
- Member calls (includes standard addons): `Add`, `Delete`, `DeleteAll`, `Exists`, `FindCSmPlayer`, `Get`, `GetKeys`, `GetSize`, `Set`, `SortAsc`.
- Native types: `CGamePlaygroundUIConfig`, `CSmArenaClient`, `CSmScriptPlayer`, `CTrackMania`, `CTrackManiaNetwork`, `CTrackManiaNetworkServerInfo`.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### HttpAudit.as

- Namespaced: `IO::SetClipboard`, `Time::Now`, `Time::Stamp`, `UI::Begin`, `UI::Button`, `UI::End`, `UI::SameLine`, `UI::Text`, `UI::TextWrapped`.
- Member calls (includes standard addons): `InsertLast`, `RemoveAt`, `Resize`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### InstanceValidation.as

- Namespaced: `Crypto::Sha256`, `Json::Parse`, `Json::Value`, `Json::Write`, `MLFeed::GetRaceData_V4`, `MLFeed::PlayerCpInfo_V4`, `Net::HttpMethod::Get`, `Net::HttpRequest`, `Time::Now`, `Time::Stamp`, `UI::Button`, `UI::TextWrapped`.
- Member calls (includes standard addons): `ResponseCode`, `String`, `ToLower`.
- Native types: `CSmArenaClient`, `CTrackMania`.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### LocalRecordingManager.as

- Namespaced: `Crypto::Sha256`, `IO::File`, `IO::FileExists`, `IO::FileMode::Write`, `IO::FromStorageFolder`, `IO::SetClipboard`, `Json::FromFile`, `Json::Object`, `Json::Value`, `Json::Write`, `Time::Stamp`, `UI::Button`, `UI::SameLine`, `UI::TextWrapped`.
- Member calls (includes standard addons): `Contains`, `EndsWith`, `ToLower`, `Write`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### Main.as

- Namespaced: `UI::MenuItem`.
- Member calls (includes standard addons): `Delete`, `Exists`, `Set`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### Pairing.as

- Namespaced: `IO::File`, `IO::FileExists`, `IO::FileMode::Read`, `IO::FileMode::Write`, `IO::FromStorageFolder`, `IO::SetClipboard`, `Json::Parse`, `Json::Value`, `Json::Write`, `Math::Min`, `Net::HttpMethod::Post`, `Net::HttpRequest`, `Time::Now`, `Time::Stamp`, `UI::Begin`, `UI::Button`, `UI::End`, `UI::InputText`, `UI::InputTextFlags::ReadOnly`, `UI::SameLine`, `UI::Text`, `UI::TextWrapped`.
- Member calls (includes standard addons): `Finished`, `ReadToEnd`, `ResponseCode`, `Split`, `Start`, `StartsWith`, `String`, `SubStr`, `ToLower`, `Write`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RaceEvents.as

- Namespaced: `Json::Object`, `Json::Value`.
- Member calls (includes standard addons): none.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### ReceiptTracking.as

- Namespaced: `Json::Parse`, `Json::Value`, `Json::Write`, `Math::Min`, `Net::HttpMethod::Get`, `Net::HttpRequest`, `Time::Now`, `Time::Stamp`, `UI::Button`, `UI::TextWrapped`.
- Member calls (includes standard addons): `ResponseCode`, `Split`, `StartsWith`, `String`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RecorderBuild.as

- Namespaced: none.
- Member calls (includes standard addons): none.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RecordingDelivery.as

- Namespaced: `Crypto::Sha256`, `IO::File`, `IO::FileExists`, `IO::FileMode::Read`, `IO::FromStorageFolder`, `IO::SetClipboard`, `Json::Array`, `Json::FromFile`, `Json::Object`, `Json::Parse`, `Json::ToFile`, `Json::Value`, `Json::Write`, `Math::Min`, `Net::HttpMethod::Get`, `Net::HttpMethod::Post`, `Net::HttpRequest`, `Time::Now`, `Time::Stamp`, `UI::Begin`, `UI::Button`, `UI::End`, `UI::InputText`, `UI::PopID`, `UI::PushID`, `UI::Separator`, `UI::Text`, `UI::TextWrapped`.
- Member calls (includes standard addons): `Contains`, `EndsWith`, `InsertLast`, `ReadToEnd`, `Resize`, `ResponseCode`, `StartsWith`, `String`, `SubStr`, `ToLower`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RecordingFolders.as

- Namespaced: `IO::CreateFolder`, `IO::FileExists`, `IO::FromStorageFolder`, `IO::IndexFolder`.
- Member calls (includes standard addons): `Contains`, `EndsWith`, `InsertLast`, `Resize`, `SubStr`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RoomContext.as

- Namespaced: `Json::Parse`, `Json::Value`, `Json::Write`, `Net::HttpMethod::Get`, `Net::HttpRequest`, `Time::Now`.
- Member calls (includes standard addons): `ResponseCode`, `String`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### RoomPresence.as

- Namespaced: `Json::Array`, `Json::Object`, `Json::Parse`, `Json::Value`, `Json::Write`, `MLFeed::GetRaceData_V4`, `MLFeed::PlayerCpInfo_V4`, `Net::HttpMethod::Get`, `Net::HttpMethod::Post`, `Net::HttpRequest`, `Time::Now`, `UI::TextWrapped`.
- Member calls (includes standard addons): `Add`, `Exists`, `InsertLast`, `ResponseCode`, `Set`, `SortAsc`, `StartsWith`, `String`.
- Native types: `CSmArenaClient`, `CTrackMania`.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

### SessionDiscovery.as

- Namespaced: `Json::Array`, `Json::Parse`, `Json::Value`, `Json::Write`, `Net::HttpMethod::Get`, `Net::HttpRequest`, `Time::Now`, `UI::Button`, `UI::PopID`, `UI::PushID`, `UI::Text`, `UI::TextWrapped`.
- Member calls (includes standard addons): `ResponseCode`, `StartsWith`, `String`.
- Native types: none.
- [ ] Source review and naming/architecture cleanup. [ ] Installed signatures and version. [ ] Native compile. [ ] Scenario checks.

