# Admission → Registration → Recorder pairing

**Decision approved 2026-12-10 Central; source implementation staged in draft PR #25.** This is the milestone 2.2 implementation contract and acceptance record, not production commissioning. [Roadmap](RESTRUCTURE.md) · [Handoff](integration-handoff.md) · [Gap register](integration-gap-register.md).

## Authority and state boundaries

1. **Admission:** Applicant submits the configured Activity application. It is retained as an `applications` record and routed to the Administration Staff Inbox. An authorized Administration reviewer may accept, decline or request changes. Acceptance records review/audit information and the approved immutable Trackmania account binding; **it does not create/allocate a TMID, activate membership, pair a Recorder or open a separate support ticket**. Existing TMIDs are not renumbered.
2. **Registration:** The already-admitted applicant (or an authorized backend actor) explicitly registers the **same Discord identity and Trackmania account approved by staff**. The shared `registerPlayer` service gates both backend `POST /v1/players` and Discord `/player register`. No accepted admission → reject before TMID allocation. Approved account mismatch → reject. Matching existing Discord/Trackmania record → retain its TMID; otherwise assign through the canonical TMID sequence. On successful registration, activate membership and associate the resulting TMID with the accepted application.
3. **Recorder pairing:** Remains a separate post-registration action. Existing pairing and validation trust boundaries are unchanged; successful admission alone does not satisfy pairing prerequisites. Keep actual positive live redemption, persistent authorization and validation in the P0-10 gates.
4. **Isolated testing:** Existing signed `/testing register` → isolated panel service invokes the same registration function with an explicit admission bypass **only when `ZENITH_COMPETITION_ENVIRONMENT=testing`**. Production requests asking for the bypass are rejected. Do not merge sandbox credentials/identities or manually reassign historical TMIDs.

## Staff-facing application identity and routing

- Applications belong in the **Administration Staff Inbox**, not the generic ticketing system; the later Admin → Admissions redesign is [deferred](future-admin-admissions.md).
- Source of truth for staff display is the Discord OAuth global display name or username captured at application save time; the verified Trackmania name is a fallback, then neutral “Applicant”. Keep Discord snowflakes internally for authenticated joins and audit; **never show raw Discord IDs as ordinary applicant titles, summaries or review-page fallback**.
- New submissions use human-readable titles/summaries. The inbox read path joins to the application record so **preexisting staff inbox rows with old ID-bearing text are also rendered by name**, without deleting historical evidence.
- **Staff notification defect still open:** The existing submit path inserts an inbox item, but has no corresponding Discord message dispatch. A bounded follow-up must send a private application-arrived notice to a verified Administration audience using the reviewed Staff Discord destination, safe mentions, durable idempotent delivery and failure evidence. It must not leak answers, age, identifiers or Trackmania account tokens into public channels. Do not repurpose a public ticket channel, silently add staff pings or turn on an unverified destination.

## Implementation / acceptance checklist

- [x] Application acceptance is separated from registry creation and membership activation in source (commit pending CI).
- [x] Shared registry checks accepted admission and exact TM account before allocating a new TMID (commit pending CI).
- [x] Existing identity/TMID preserved when Discord and Trackmania account both match (regression added, CI pending).
- [x] Discord command uses the shared gate and reports post-registration activation; backend uses the same gate (source review).
- [x] The scoped testing panel retains a testing-only bypass (source review; production flag guard).
- [x] New and existing Staff Inbox application rows render an applicant name, not raw Discord ID; review API omits unnecessary raw ID (regression added, CI pending).
- [ ] Inspect complete GitHub CI outcomes on the final docs/code head; fix failures. Synthetic scripts are not equivalent to live acceptance.
- [ ] Confirm actual Staff Discord inbox display of the already-submitted application, including absence of ID and no accidental public disclosure.
- [ ] Implement and test the dedicated private **new application notification** on a verified Staff Discord destination; capture positive send and retries/failures; do not activate destinations without authorization.
- [ ] Check competing/concurrent reviewer decisions, exact admitted-account matching, legacy TMID preservation and both registration paths in an authorized isolated/live test.
- [ ] Confirm Recorder pairing and post-pair validation using the approved registered identity. No production activation or change to remote data permitted here.

## Boundaries / next action

This change is a focused correction of a release-blocking identity lifecycle plus applicant identification UX. No new ticket service, Admin Admissions redesign, mass data cleanup, new Discord command, remote migration, live notification activation, production deployment or wholesale merge is approved. Track remaining notification and registration/live acceptance under the existing IG/P0-10 program. As of the source checkpoint before this document, the latest source commit is `e577c30cb5fe9e8044b4313170b0d451f9e78cc6`, **CI not yet observed for that commit**.


## 2026-12-10 — revised community admission and season registration (approved)

Supersedes the preceding staff-admission-first lifecycle. Rules bot exclusively grants Member (`1551675104575098940`); Zenith reads fresh guild membership and role presence, never grants/removes/reconciles Member. A member may submit a single competitive registration for active or upcoming season using existing application questions, age policy, Trackmania identity and restricted Administration review. Approval establishes/preserves permanent TMID and activates the selected season registration; no separate player-facing admission or identity registration step. Registered (`1552991795913433248`) is an unrostered/FA role, not the authoritative season record. Signing replaces Registered with team role; release restores Registered only when eligible registered and unrostered; withdrawal/rollover reconcile against applicable seasons. Member persists independently. Preserve historical applications, IDs, privacy protections, recorder pairing and isolated testing. Resolve overlapping seasons/rosters using explicit season-scoped records; do not silently convert historical admission approvals into season approvals. Staff notification remains open and must target restricted Administration. Role hierarchy and real guild checks remain commissioning gates. Source review confirms current active-season registration auto-activates, applications lack season scope, and existing Member synchronization conflicts with new ownership. Implementation and regression/CI/live acceptance pending; no production role changes or deployment. Existing IG-ADM-01/04 acceptance criteria superseded by this policy; IG-ADM-02/03 remain open. Next implement coordinated schema/API/UI/review/role changes and test no Member mutations, fresh role gate, approval/decline, existing TMID, season selection and roster transitions.


### 2026-12-10 — community role foundation source checkpoint

Source commits `2aa8e73`, `f7e5ceb`, `a7a377a`, `3aac160` on draft PR #25: legacy syncLeagueMemberRole is a compatibility no-op, Member excluded from mapping reconciliation and bulk role targets; fresh Discord guild member lookup verifies configured Member role and not pending, fails closed on malformed/unavailable responses. Member and Registered IDs configured as defaults (persisted runtime settings may override; verify before commissioning). Existing Activity application PUT/POST checks Member server-side, regression script now covers no writes, positive/negative role, pending and unavailable Discord. CI not yet confirmed. This is a **partial foundation only**: old accepted-application identity gate and active-season direct registration still exist, season-scoped application schema/review/approval, UI, Registered role transitions and private staff notification remain open. Do not deploy this intermediate state or claim end-to-end acceptance. No live role/config changes, migration, deploy or merge. Next coordinate season-specific application storage and approval with identity allocation, disable old direct season activation, expose Member state in UI, implement Registered/roster transitions and run CI. Keep isolated testing and canonical TMID preservation.
