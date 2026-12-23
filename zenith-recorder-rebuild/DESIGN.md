# Recorder data flow

Original reference: zenith-recorder on main, commit 21e3569733ab946b418f8b68dd0d1399ebc6ea26. This v0.0.14 review candidate is a separate targeted revision of the clean rebuild at ec35acca246c8cc776f928c6fbe977d15366a384. The previous source remained read-only during the revision.

| Trigger | System | Input | Output |
|---|---|---|---|
| Start plugin / link account | Account | Pairing code, redeem, saved device, renew, revoke | Scoped upload capability; environment-bound credential file |
| Refresh sessions / select | Sessions | /sessions, /matches or /scrims/{id}/context | Fresh expected room and frozen session scope; manual labels supported |
| Auto-record / presence enabled | Rooms | /whitelist, game room, map, racing account observations | Approved login, optional coalesced presence report including clear |
| Linked launch / room visit | AutoRecord | /instance, version, native account, approved server login | Version/account check and current eligible session; auto-start once per visit |
| Manual or auto arm | Capture | Live playground, session, room context | session_open and room_context events |
| UI phase / map / race counters | Race | MLFeed V4 and supplemental TeamsMM V1 | Map, round, phase, warmup/team/finish order, clock and podium observations |
| Player feed | Players and Speed | MLFeed V4 player fields and native ScriptAPI | Player/roster, spectator, finish and confirmation, scoring updates, elimination, checkpoint and respawn evidence |
| Significant event / timer / stop | Journal | Immutable ordered observations | Verified snapshots, final journal; retain prior if successor not verified |
| Startup / refresh | Recordings | Current rebuild files and consent / receipt / local choices | Longest compatible snapshot, exact consent-pinned bytes, recovery or review |
| Choose destination | Delivery | Match attribution preview, explicit claim and consent, or scrim ID | Durable consent with origin, owner, hash, exact byte count |
| Queued upload / retry | Delivery | Raw journal and recording ID | Immutable archive acknowledgment; no client-side competitive credit |
| Select archived receipt | Receipts | Owned receipt status | Live read-only progress / team receipt status / official result |
| Every HTTP request | ZenithAPI | Fixed route, explicit headers, bounded JSON | Response status or error, elapsed time, persistent sanitized log |

The API layer is the only network caller. No Nadeo endpoint or guessed URL. The current backend expects server logins, not numeric club-room IDs. MLHook is a documented dependency of MLFeedRaceData, but no verified stable live club/room lookup is wired into this build. Room identity remains advisory. Data contract field names, event names, source labels, UUID, byte hashes and exact consent checks are preserved for backend compatibility. Unknown official scores/roles are never inferred. All raw rounds are retained; classification and quorum belong to the backend.

Storage remains compatible with the clean rebuild, and separate from the original recorder. No legacy import, automatic archive deletion, retention countdown, probe artifacts or prior logs. The user can protect, pause, resume, retry, export or keep local. The actual archived deletion policy remains deferred until filesystem acceptance. No new third-party API call is required for the rebuild. Runtime validation remains separate.
