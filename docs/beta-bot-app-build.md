# Zenith Beta Bot + Activity Build

This document records the original beta-season scope for the Zenith Discord bot / Discord Activity combination. Current integration sequencing is in [client-integration-roadmap.md](client-integration-roadmap.md); later foundations do not by themselves adopt deferred rules or commission modules.

## Goal

Ship a serverless beta operations platform on the existing Zenith Cloudflare Worker + D1 backend. No always-on Discord Gateway process is required for the Worker-owned beta interaction surface. This is not a claim that every Zenith service is serverless: the separate scrim coordinator uses a persistent process and PostgreSQL; standalone OPS tooling also exists. Deployment and command ownership must be explicitly reviewed before commissioning.

Discord is used for quick actions, notifications, tickets, and match-scheduling acknowledgements. The Discord Activity is used for forms, dashboards, staff work queues, and admin configuration. D1 is authoritative for league state.

## Beta architecture

```text
Discord slash commands / buttons / modals
                    |
                    v
              POST /interactions
                    |
       +------------+------------+
       |                         |
       v                         v
Zenith Activity              Zenith API
       |                         |
       +------------+------------+
                    |
                    v
                   D1
```

The existing Nadeo auth Worker remains separate.

## In scope

### Player-facing
- Player identity / registration using the existing D1 player registry.
- Application workflow.
- Season registration.
- My Zenith / player status view.
- Ticket opening and ticket conversation.

### Staff-facing
- Department + position authorization:
  - Department (Ops, Dev, Admissions/Admin, Media, etc.)
  - Member / Lead / Head
  - one Lead may be designated 2IC
  - Temp assignments
  - emergency/admin authority
- Staff Inbox / Queue.
- Application review.
- Existing ticket workflow.
- Manual quarantine and recovery verification.
- League administration for active season and maps.

### Match scheduling
Availability collection is explicitly out of beta scope.

Scheduling is direct negotiation through the bot / Activity:
1. A permitted franchise staff member proposes one or more match times.
2. The backend validates the actor, match, season, and proposal state.
3. The bot posts the proposal with interaction buttons.
4. Each franchise acceptance is recorded by franchise, not by raw click count.
5. When required parties accept the same proposal, the backend commits the scheduled time.
6. Discord posts the confirmed time and the accepting staff identities.
7. Changes after lock use a new scheduling proposal or an authorized staff override.

All times are stored as UTC timestamps. UI surfaces render them in the viewer's local timezone.

### Public/basic
- Player lookup without exposing private identity fields.
- Schedule / match-time lookup.
- Basic help / discovery.

## Deferred until after beta

- Availability and availability optimization.
- Scrim workflows.
- Transactions.
- Free agency / waivers / post-draft movement.
- Draft system (beta is Bring Your Own Team).
- Automated moderation and automatic suspicious-link quarantine.
- Public dataset export platform.
- Advanced notification preferences.
- Complex caching / KV unless a concrete beta need appears.
- Full audit-history UI.

## Interface split

### Discord
Best for:
- quick commands
- ticket creation
- match-time proposal notifications
- accept / reject / request-change buttons
- scheduled-match confirmations
- role synchronization
- pings / action-required notices
- manual quarantine actions
- parser / submission actions

### Activity
Beta navigation:
- My Zenith
- Apply
- Season Registration
- Matches
- Staff Inbox (authorized staff only)
- Admin (authorized admins only)

The Activity is a client. It does not own league rules.

## Backend authority rules

- D1 is the source of truth.
- Discord roles provide visible grouping and an initial access wall.
- The backend performs the final authorization check for every privileged action.
- Important multi-step mutations must be idempotent.
- Audit events are append-only.
- Bot / Activity clients must never directly decide permission-sensitive league state.

## Configurable league presentation

League terminology and form content are configuration, not permission keys.

Examples:

```text
internal key                         default display
franchise.position.gm              GM
franchise.position.agm             AGM
franchise.position.captain         Captain

question_1                         Question 1
question_2                         Question 2
question_3                         Question 3
```

An administrator may later change the display values to:

```text
franchise.position.gm              Owner
franchise.position.agm             Senior Advisor
franchise.position.captain         Race Captain
```

without changing authorization logic or historical data.

Rules:

- Internal keys are stable and should not be renamed when league terminology changes.
- User-facing labels/prompts are read from D1 with code defaults as fallback.
- Application answers are keyed by stable `question_key`.
- Each application stores a snapshot of the question schema it was submitted against so later edits do not rewrite historical meaning.
- Trackmania identity fields used to create/link the permanent TMID are fixed identity data, not configurable questionnaire content.
- The Admin UI can edit these labels/questions later without a schema migration.

## Canonical player identity

Zenith TMID is the permanent canonical identity for a person inside league systems.

```text
TM17 (canonical Zenith identity)
├── Discord user ID      — authentication / mentions / Discord delivery
├── Discord display name — presentation metadata
├── Trackmania account ID — private game-platform identity
└── Trackmania name      — presentation metadata
```

Rules:

- Domain records should reference `tmid_number` whenever the person already has a Zenith identity.
- Discord authentication resolves `Discord ID -> TMID` at the system boundary; downstream league logic acts on TMID.
- Trackmania/Nadeo/TMIO integration resolves `TMID <-> Trackmania account ID` only where the external game identity is actually required.
- TMIDs are permanent and are never recycled.
- Deactivating/leaving Zenith changes membership state; it does not delete the player identity.
- Applications and support tickets may begin with Discord identity because the person may not have a TMID yet. Once linked/accepted, those records retain or add their TMID association.
- Staff assignments, franchise authority, league-admin grants, season registrations, match scheduling actors, quarantine cases, and future stats/results should be TMID-backed.
- Audit records may retain Discord/account metadata describing the source action, but TMID is the canonical actor when one exists.

## Identity hardening required during beta build

The current player registry exposes Trackmania account identity too broadly for the planned recovery model.

Before quarantine recovery is enabled:
- Public player responses must not include Trackmania account ID.
- Public player responses must not include a Trackmania.io URL that reveals the account UUID.
- Recovery submission is compared server-side and only MATCH / NO MATCH is surfaced.
- Failed attempts are rate-limited and only the result is retained.

Zenith TMIDs are permanent league identities. A future implementation should deactivate membership rather than recycle an identity.

## D1 beta entities

Migration 0004 prepares:
- seasons
- maps
- season map assignments
- applications
- season registrations
- staff assignments
- staff inbox items
- matches
- schedule proposals
- schedule acknowledgements
- quarantine cases
- quarantine recovery attempts

Existing tables remain authoritative for:
- player registry
- tickets
- capability sessions
- audit events
- idempotency

## Planned API groups

Exact response shapes can evolve during implementation, but beta endpoints should stay grouped by domain.

```text
/v1/activity/auth/*
/v1/me
/v1/applications/*
/v1/seasons/*
/v1/registrations/*
/v1/staff/assignments/*
/v1/staff/inbox/*
/v1/matches/*
/v1/matches/:id/schedule-proposals/*
/v1/admin/seasons/*
/v1/admin/maps/*
/v1/security/quarantine/*
```

Discord interactions are accepted at:

```text
POST /interactions
```

## Scheduling state model

```text
UNSCHEDULED
   |
   v
PROPOSAL OPEN
   | accepted by both franchises
   v
SCHEDULED
   | later change requested
   v
NEW PROPOSAL / STAFF OVERRIDE
```

A rejected, cancelled, or superseded proposal remains historical and is never silently rewritten.

## Staff Inbox beta states

```text
OPEN
CLAIMED
WAITING
ESCALATED
RESOLVED
```

Claiming is coordination, not an exclusive lock. Authorized staff may take over an urgent item if needed; the audit trail records the change.

Beta categories:
- Applications
- Scheduling
- Tickets
- Staffing
- Security
- System

## Build order

1. Interaction endpoint + Activity shell / OAuth.
2. Central authorization model and staff assignments.
3. Identity-safe player representation.
4. Applications + season registration + My Zenith.
5. Staff Inbox + application review.
6. Match scheduling proposal / acknowledgement / commit flow.
7. Admin season + map controls.
8. Manual quarantine + recovery verification.
9. Public/basic commands and final role synchronization.
10. Regression tests, deployment checks, beta smoke test.

## Non-goal

Do not add availability back into beta as a dependency of scheduling. Match scheduling must work with direct proposed times only.

## Client integration clarification — 2026-11-29

Worker /interactions is the primary match/league interaction surface; standalone OPS retains player/staff tooling and the scrim bot owns queue/check-in, PostgreSQL activation/room/report coordination. Do not duplicate commands or register competing guild command sets without deployment review. Activity is a client of the same domain services. Missing-submission notices already have a backend worker; integrate status and verified-result notices rather than rebuilding it. Proposed Discord extensions and Activity completion are listed in the integration roadmap, not adopted commands. Existing beta availability deferral remains. Next shared contracts first, then recorder, Discord, scrim and Activity batches; isolated commissioning separately.
