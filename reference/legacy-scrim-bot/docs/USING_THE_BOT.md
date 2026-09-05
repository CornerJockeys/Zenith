# How The Bot Works

This guide is for players, scrim admins, and league admins who need to understand the bot without reading the source.

At a high level, the bot supports two match flows:

- **Queue scrims** — players join a configured league queue and the queue pops when its configured player count is reached.
- **Scheduled league matches** — an admin creates a match directly with the configured number of players.

League names, queue size, maps per scrim, queue order, and Casual availability come from generated league configuration. The current MLE configuration uses Academy, Champion, and Master queues, four players per scrim, and three maps per scrim; those are MLE settings rather than platform constants.

## Player Resolution

The bot's generic player flow asks the configured league integration for identity data when one is enabled, then uses TM League/local data as the standalone fallback where supported.

The current MLE adapter is `mle-sprocket`, backed by Sprocket/MLEDB. Sprocket-specific tables, fixture rules, and eligibility writes belong to that adapter and are not generic bot requirements.

## Queue Scrim Lifecycle

```mermaid
flowchart LR
  A["/queue join"] --> B["Resolve player and configured league"]
  B --> C["Configured queue reaches required size"]
  C --> D["Scrim is created"]
  D --> E["Players receive maps, deadline, and result link"]
  E --> F["Each player uses /checkin"]
  F --> G{"Everyone checked in?"}
  G -->|Yes| H["Scrim becomes active"]
  G -->|No, deadline expires| I["No-shows are penalized"]
  I --> J["Scrim is cancelled"]
  I --> K["Checked-in players return to the front of the queue"]
```

### 1. A player joins the queue

The player runs `/queue join`. They do not manually choose a division. The bot resolves their player identity, derives a configured league, and places them in the matching queue.

If the player is banned, the bot refuses the join and reports the remaining ban duration.

If the configured integration cannot resolve the player and no valid fallback identity is available, the bot refuses the join. The exact registration path depends on the league adapter. For the current MLE adapter, that can mean correcting the player's MLE/Sprocket identity data.

### 2. The queue pops

When the queue reaches `scrims.queueSize` from league configuration, the bot creates a scrim and selects `scrims.mapsPerScrim` maps from the least-played pool for those players.

The scrim starts in `checking_in` status with the configured check-in timeout. Each player receives:

- the scrim ID
- the league/queue
- the player list
- the selected map list
- the check-in deadline
- the result-submission link

If configured, the bot also posts the scrim notification in a queue-specific Discord channel.

### 3. Players check in

Each player runs `/checkin` while the scrim is still inside its check-in window.

- Already checked in → the bot confirms that state.
- Deadline expired → the bot reports that the window closed.
- Final required player checks in → the scrim becomes `active`.
- Players are still missing → the bot confirms the check-in and waits.

### 4. The timeout path

If the check-in deadline passes before every required player confirms:

- no-show players receive a dodge penalty
- the scrim is cancelled
- players who did check in return to the front of their queue

Returning checked-in players to the front prevents them from losing queue position because someone else failed to appear.

### 5. After the match

The downstream parser/verifier records the completed result. Once a scrim is completed with winner data, the bot can process Elo automatically. An admin can also run `/admin calc-elo` when manual processing is required.

Current replay submission still uses the Apps Script path configured by `APPSCRIPT_BASE_URL`.

## Scheduled League Match Lifecycle

Scheduled matches use the same configured league rules but skip the queue-pop/check-in wait.

```mermaid
flowchart LR
  A["/admin create-match"] --> B["Configured player slots are supplied"]
  B --> C["Players are auto-checked in"]
  C --> D["Match starts active"]
  D --> E["Result is verified later"]
  E --> F["Scrim is completed"]
  F --> G["Elo can be processed"]
```

### When to use this flow

Use `/admin create-match` when the participants are known in advance. The registered Discord command exposes one required player option for each configured queue slot, so changing league queue size changes the command surface after commands are redeployed.

The current MLE integration also exposes optional fixture/franchise/schedule metadata for its Sprocket-backed scheduled-match linkage. Those fields are provider-specific compatibility options rather than generic match requirements.

## Admin Operations

The `/admin` command covers queue management, moderation, scheduled matches, Elo, state inspection, and current MLE provider administration.

Generic league selections in `/admin` are generated from league configuration rather than hardcoded division names.

Important operations include:

- `/admin queue-reset` — clear one configured queue or all queues.
- `/admin ban` / `/admin unban` — manage queue bans.
- `/admin stats` / `/admin dodges` — inspect moderation history.
- `/admin create-match` — create a scheduled match using the configured player count.
- `/admin calc-elo` — process Elo for a completed match.
- `/admin state ...` — inspect live and scheduled scrims.

MLE/Sprocket-specific roster, fixture, audit, identity-backfill, and account-link tooling remains available for the current MLE implementation and should be treated as provider administration rather than a requirement for other leagues.

## Common Day-Of-Event Checklist

1. Check queue health with `/queue status`.
2. Watch for queue-pop DMs/channel notifications.
3. Confirm all required players check in before the configured deadline.
4. Make sure completed matches reach the parser/verifier flow.
5. Use `/admin calc-elo` only when automatic processing has not already completed.

## Quick Mental Model

- Queue rules come from league configuration.
- Queue scrims start from `/queue join`.
- Scheduled matches start from `/admin create-match`.
- `checking_in` means attendance is still pending.
- `active` means the match is live.
- `completed` means downstream/result processing can finish.
- `cancelled` means the match was abandoned, commonly because check-in failed.
- MLE/Sprocket is the current external integration, not the identity of the reusable bot.
