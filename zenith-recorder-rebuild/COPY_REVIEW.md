# Player-facing wording — owner review

The existing UI labels were deliberately retained unless an error needed to identify a different failure. Suggestions below are not approved copy. Internal API keys, event types, schema names and stored statuses must not be renamed just to alter display text. Format backend status values for display separately if desired; preserve their distinctions. The HTTP log is diagnostic, not player guidance.

| File | Current wording | Possible replacement / consideration |
|---|---|---|
| Account | Ask the sandbox operator to approve this code | Send this code to the Zenith test admin (confirm who approves) |
| Account | Approve with /recorder pair in Zenith Discord | Enter the code using /recorder pair in the Zenith Discord |
| Account | Restoring authorization | Reconnecting |
| Account | Revocation pending | Disconnecting (pending confirmation) |
| Account | Device revoked; local credential cleanup failed | Disconnected, but couldn't clear the saved login |
| Account | Invalid or other-environment credential file | Saved login is invalid or for a different environment |
| Account | Resolve credential storage before linking again. | Couldn't access your saved login information |
| Account | Authorization revoked or expired; link again | Please reconnect your account |
| Account | Linked for this launch; credential save failed | Linked, but you'll need to reconnect next time |
| AutoRecord | Instance not checked | Connection not verified |
| AutoRecord | Device validated; game account: matches | Account verified (display mismatch and unknown distinctly) |
| AutoRecord | Instance check unavailable; manual capture remains available | Couldn't verify the connection. You can still record manually. |
| AutoRecord | Automatic assignment not confirmed | No eligible session confirmed |
| AutoRecord | Link recorder to validate instance | Link your account to enable automatic recording |
| Main | Report approved-room presence | Share room activity (clarify approved rooms only) |
| Rooms | Central approvals current | Approved rooms and maps updated |
| Rooms | Central approvals unavailable or inactive | Couldn't load approved rooms and maps (off vs failure distinct) |
| Rooms | Current map is outside central approvals; recording evidence is retained. | This map isn't approved. Your recording will still be saved. |
| Rooms | Room presence reported | Room activity shared |
| Capture | Recording observations | Recording |
| Capture | Stable club/room ID unavailable; server login is advisory. | Room ID unavailable; room match not verified |
| Capture | Capture setup failed; inspect local storage | Couldn't start recording. Check local storage. |
| Capture | Refresh the session context or choose manual capture | Refresh session details or record manually |
| Capture | Polls / events / checkpoint bytes | Could be diagnostic-only; render bytes as a readable size |
| Capture | Unsaved evidence in memory; keep the recorder open. | Recording hasn't been saved. Keep the plugin open. |
| Capture | Upload requires consent in Recordings. | Confirm your upload in Recordings |
| Sessions | Refresh relevant sessions | Refresh sessions |
| Sessions | No session context loaded | No session selected |
| Sessions | Eligible room context loaded (advisory) | Room details loaded (not verified) |
| Sessions | Session revision changed; refresh and select again | Session details changed. Refresh and select again. |
| Sessions | Scheduled UTC epoch | Show player-local readable date/time after verifying time formatting API |
| Sessions | Room login matches (advisory) | Server login matches; room ID not verified |
| Sessions | Room name differs from assignment (advisory). | Room name doesn't match the scheduled room |
| Sessions | Load room context | Load session details |
| Sessions | Room login differs from assignment; evidence will retain the mismatch. | Server login doesn't match. The mismatch will be included in the recording. |
| Delivery | Select one attribution | Select your team |
| Delivery | Load franchise choices | Load team choices |
| Delivery | Schedule revision | Keep available for disputes, not necessarily primary UI |
| Delivery | Destination ID | Match or scrim ID |
| Delivery | Upload original bytes as ... | Upload recording as ... (retain destination/account confirmation) |
| Delivery | Capture revision differs; verify the destination before consenting. | The schedule changed since this recording. Check the destination before uploading. |
| Delivery | Original recording differs from consent | The recording changed after you confirmed the upload |
| Delivery | Consent: ... | Confirmed upload: ... |
| Delivery | Claim: ... | Submitted for: ... |
| Delivery | Credit is checked at submission. Uncredited evidence cannot satisfy either team's quorum. | An uncredited recording does not count as either team's required submission. |
| Delivery | Consent belongs to a different or unlinked account. | Reconnect the account that confirmed this upload. |
| Delivery | Original archive receipt confirmed again | Re-upload confirmed |
| Delivery | Archive confirmed; original recording retained | Upload confirmed. Recording saved locally. |
| Delivery | Pause delivery | Pause upload |
| Delivery | Resume original submission | Resume upload |
| Delivery | Retry original submission now | Retry upload |
| Receipts | Select a receipt to track | Select a submission to track |
| Receipts | Backend receipt status | Submission status |
| Receipts | Receipt scope | Submission schedule revision |
| Receipts | Receipt counts do not establish independent quorum. | Both teams must submit recordings for normal match verification. |
| Receipts | Administratively adjudicated | Result decided by league staff |
| Receipts | No fresh backend status; saved acknowledgment unchanged. | Couldn't refresh submission status. Your upload receipt is still saved. |
| Receipts | Raw team keys, processingState, reviewState, result sourceKind | Consider player-facing labels for backend values; don't infer an official result |
| Recordings | Awaiting consent | Awaiting upload confirmation |
| Recordings | Archive confirmed | Upload confirmed (not verified result) |
| Recordings | Delivery paused | Upload paused |
| Recordings | Local only - no map observed | Saved locally — no map recorded |
| Recordings | Export exact JSON copy | Export recording |
| Recordings | Exact JSON export verified | Recording exported |
| Recordings | Recordings are retained locally; no automatic archive deletion. | Recordings are kept on your PC. |
| Recordings | Protect recording | Verify whether protection is useful before automatic retention is enabled |
| Journal | Checkpoint saved | Backup saved (avoids Trackmania checkpoint ambiguity) |
| Journal | superseded file retained | Previous backup kept |
| ZenithAPI | HTTP log | Developer / connection log (retain status, route and elapsed time) |

Review newly differentiated failures in Delivery, Receipts, LocalState, Account, AutoRecord and Recordings as well. Prefer a clear next step where the player can act, and leave backend terminology in diagnostics. Keep status semantics intact: an archive receipt is not proof of the match result, local recording is not submission, and a server-login match is not verified numeric room identity.
