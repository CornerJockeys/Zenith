# Queue Event System

The bot sends Discord notifications when configured queues pop and when check-in windows expire.

## Event Flow

### Queue Pop Event

When a configured queue reaches `scrims.queueSize` players:

1. **Queue Service** emits a `queuePop` event.
2. **Queue Event Handler** catches the event.
3. Each player receives a DM containing:
   - scrim ID and resolved league/queue
   - the full configured player list
   - the configured map list (`scrims.mapsPerScrim`)
   - the check-in deadline
   - the current replay/result-submission link
4. If a queue-specific Discord channel is configured, the bot also posts the notification there.

The current MLE configuration uses four players and three maps. Those values are league configuration, not queue-event constants.

### Check-In Timeout Event

When `QUEUE_CHECK_IN_TIMEOUT` expires before every required player checks in:

1. **Queue Service** emits a `checkInTimeout` event.
2. **Queue Event Handler** identifies checked-in and missing players.
3. No-show players receive the configured dodge penalty.
4. Checked-in players receive a cancellation notice and are returned to the queue with priority when eligible.

The default check-in timeout remains 300 seconds unless overridden by environment configuration.

## Discord Notifications

### Queue Pop DM

Conceptually, a queue-pop message contains:

```text
SCRIM MATCH FOUND

Use /checkin before the deadline.

- Scrim ID
- League / queue
- Configured player list
- Configured map list
- Check-in deadline
- Result-submission link
```

Do not assume four players or three maps when changing league configuration; notification rendering should use the event payload.

### Dodge Penalty DM

The no-show notification contains the penalty duration, recent dodge context, and queue-impact information.

### Match Cancelled DM

Players who checked in receive confirmation that the match was cancelled and, when applicable, that they were returned to the queue with priority.

## Optional Channel Notifications

Queue notification channel names are derived from configured queue keys. Environment variables use the form:

```env
SCRIM_CHANNEL_<QUEUE_KEY>=123456789012345678
```

For the current MLE config, examples include:

```env
SCRIM_CHANNEL_ACADEMY=123456789012345678
SCRIM_CHANNEL_CHAMPION=123456789012345678
SCRIM_CHANNEL_MASTER=123456789012345678
SCRIM_CHANNEL_CASUAL=123456789012345678
```

Those names are examples for MLE, not a fixed list built into the platform.

## Implementation Details

Queue event handling lives under `src/handlers/`. The handler uses the scrim/event state produced by queue services rather than maintaining a separate league-rule table.

League queue size, queue keys, maps per scrim, and Casual availability are provided by generated league configuration. Timing values such as check-in timeout and dodge durations remain runtime environment configuration.

## Replay URL

The current replay/result link is generated from `APPSCRIPT_BASE_URL`. The Apps Script path is a current implementation detail and can be replaced later without changing league queue rules.

## Testing Queue Events

For local tests:

1. start the local database or configured PostgreSQL instance
2. use player records with Discord IDs you control
3. confirm `/queue join` places players into the expected generated queue
4. fill the queue to its configured size
5. confirm all players receive the configured player/map payload and deadline
6. test both full check-in and timeout paths

When testing another league configuration, verify the event payload changes with `scrims.queueSize`, `scrims.mapsPerScrim`, queue keys, and Casual settings rather than assuming the current MLE values.
