# Scrim production pilot

The pilot uses the existing Northflank queue coordinator, the production Discord Worker and production D1/R2. It runs a four-player 1v1v1v1 queue with three maps per scrim, selected through the assigned room. The internal evidence policy is `development`, which cannot award rating or eligibility points. No Openplanet plugin or Nadeo automation is required. The pilot assigns existing rooms and does not provision rooms or change their maps.

## Before release

1. Provision a dedicated Northflank deployment service named `zenith-scrim-pilot-prod` and a build service connected to this repository's main branch. Build the exact release SHA before dispatch. Disable automatic deployment for the pilot service. Use Node 24, build `shared/room-provisioning` before `bot/Zenith/scrim`, and start with `npm run --prefix bot/Zenith/scrim pilot:start` from the repository root. Expose the configured bridge port over HTTPS. Keep the service dedicated to this pilot.
2. Use a dedicated production pilot PostgreSQL database and non-superuser role. Apply the reviewed scrim PostgreSQL migrations separately using the existing migration tooling after verifying the target. Startup performs read-only identity and migration checks and refuses pending or unknown migrations. Do not point this service at the beta database.
3. Configure the Northflank runtime with `ZENITH_COMPETITION_ENVIRONMENT=production`, `SCRIM_PRODUCTION_PILOT_ENABLED=true`, `SCRIM_PILOT_DATABASE_NAME`, `DATABASE_URL`, `TM_LEAGUE_API_BASE_URL=https://zenith-api.zenithtrackmania.workers.dev`, `SCRIM_RECORDING_SEASON_ID` (an active production season), `SCRIM_COORDINATOR_TOKEN`, `SCRIM_STATUS_BRIDGE_ENABLED=true`, `SCRIM_STATUS_BRIDGE_TOKEN`, `SCRIM_STATUS_BRIDGE_PORT`, `SCRIM_PILOT_COMMAND_TOKEN`. Leave `SCRIM_PILOT_MAPS_JSON` unset. The pilot uses four individual racers and three maps per scrim, with no approved map list. Use distinct 64-character lowercase hex bridge tokens. Leave sandbox development, beta ingress and provider room sync settings unset or disabled.
4. Configure the production Worker secrets `SCRIM_COORDINATOR_TOKEN` and `SCRIM_PILOT_COMMAND_TOKEN` to match the corresponding Northflank values. Keep secrets in the provider secret stores. The production coordinator token is shared with the existing authenticated coordinator endpoint.
5. Configure the GitHub environment `zenith-scrim-pilot` with required reviewers. Variables are `NF_PROJECT_ID`, `NF_BUILD_SERVICE_ID` and `SCRIM_PILOT_BRIDGE_ORIGIN` (the dedicated service HTTPS origin). Secrets are `NORTHFLANK_API_TOKEN`, `SCRIM_PILOT_COMMAND_TOKEN`, `CLOUDFLARE_API_TOKEN` and `DISCORD_BOT_TOKEN`. Scope provider tokens to the necessary services. The Discord token must belong to the canonical Zenith application. Set the production scrim operational state to enabled through the audited admin control when ready.
6. Verify production D1 migrations are already applied. The pipeline refuses pending migrations and never applies them itself. Verify the current production Worker release is suitable for deployment. Configure existing rooms in the pool before opening the queue.

## Release

Run **Zenith scrim production pilot** from the main branch with the exact main SHA. The default `deploy=false` runs verification only. With `deploy=true` and environment approval, the workflow checks production configuration and migrations, dry-runs the Worker, promotes the pinned Northflank build, checks authenticated pilot readiness, deploys the Worker, and updates only the league guild's `/scrim` command. It never bulk-replaces Discord commands or enables competitive credit. A successful Worker health check does not prove a player interaction works. Test a real signed Discord join/check-in and manual upload before announcing the pilot.

## During the week

Players use `/scrim join`, `status`, `checkin`, `leave`, `retry`, and `info session:<id>`. The backend assigns an available pooled room after check-in. Players use `/scrim info session:<id>` for the room name and server login. Staff maintain the three maps in each room in Trackmania and share any passwords privately. Players may submit multiple original JSON exports with `/scrim submit session:<id> file:<attachment>`. Each upload is archived separately. The backend parses and reconciles evidence after the session closes. No rating or eligibility credit is issued.

A staff operator closes completed scrims from the dedicated Northflank service context. Preview with `npm run --prefix bot/Zenith/scrim pilot:complete -- SCRIM_ID`, then confirm with `npm run --prefix bot/Zenith/scrim pilot:complete -- SCRIM_ID --confirm`. The coordinator closes intake asynchronously; inspect its status before retrying. The command only requests closure for the pilot queue and configured season. Review receipts and conflicts in the existing backend. Track service costs, queue failures and submission issues during the week.

## Stop or recover

Disable `SCRIM_PRODUCTION_PILOT_ENABLED` and `SCRIM_PILOT_MUTATIONS_ENABLED` in the Worker through an approved deployment to stop player traffic. Do not delete the database or archived evidence. The existing operational state can pause queue joins while allowing check-ins. Record the prior Northflank build SHA and Worker version before release. If a release fails after promotion, inspect the service and Worker state, then restore the approved prior versions through their normal release controls. The workflow does not automatically roll back or run migrations. Normal production releases must explicitly retain or disable the pilot flags as intended.

## Room pool and rotation

After applying D1 migrations 0142 and 0143, a league admin can use the authenticated Activity API `GET /api/activity/admin/scrims/room-pool` to inspect the pool and `POST` to add or update a room. Send JSON with serverLogin, roomName and enabled (boolean). Optional maps is an ordered array of three objects with uid and name. Omit it to preserve the list, or send null to clear it. Writes require a fresh admin session and are audited. Disable a room to prevent new assignments. Existing assignments remain immutable.

The allocator considers each racer's last three assigned scrim rooms. It minimizes the number of racers with a repeat, then prefers fewer most-recent and second-most-recent repeats. Remaining ties use server login order. A room already reserved by an open scrim or provider session is excluded. If all available rooms are repeats, the best available room is used. If none is free, assignment waits for the coordinator retry. History records assignments, including scrims later abandoned, and is retained for audit. Close completed scrims promptly to release rooms.

The pilot checks observed map count and player identities during reconciliation. Room map contents and the order of observed map UIDs are not independently verified. Room assignments are reported context and do not grant Trackmania access or competitive credit.

## Room map tracking

Use Scrims in Activity administration to maintain each room's optional three-map list. Enter Trackmania map UIDs and names in room order. This list is staff-maintained metadata. It does not approve maps, modify Trackmania rooms, or restrict queue assignment. The backend snapshots the list at assignment time and shows it in /scrim info when available. Later edits apply to future assignments. Older assignments and rooms without a list show no recorded maps. Staff should update the list when changing the actual room rotation.
