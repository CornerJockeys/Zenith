# Shared Room Provisioning

Neutral room-provider package shared by league bots.

Consumers such as `bot/<LEAGUE_ID>/scrim` and `bot/<LEAGUE_ID>/ops` install this package through a local `file:` dependency and consume the committed `dist/` output. Consumer installs do not compile this package.

When developing or testing this package directly, install its development dependencies first:

```bash
cd shared/room-provisioning
npm install
npm test
npm run build
```

When source changes are made, rebuild and commit the corresponding `dist/` output so local consumers receive the same implementation without running package lifecycle build hooks.

The package owns neutral Nadeo Live Services access and room provisioning behavior. Queue/check-in policy, fallback-room matching, schedule/standings logic, and staff approval workflows remain in their respective bot domains.

## Nadeo credentials

`NadeoLiveServicesClient` accepts either a temporary static access token or a `NadeoAccessTokenProvider`. Renewable deployments should use `NadeoRefreshTokenProvider`, which exchanges a refresh token at the Nadeo core authentication endpoint, caches only the short-lived access token in memory, serializes concurrent refreshes, retains refresh-token rotation in memory, and can persist a rotated refresh token through injected callbacks.

`NadeoUbisoftBootstrapper` provides the recovery/bootstrap boundary for player-scoped `NadeoLiveServices` credentials. It exchanges Ubisoft account authentication for a Nadeo access/refresh pair without logging the Ubisoft password, Ubisoft ticket, access token, or refresh token. League/runtime code remains responsible for choosing where those durable secrets live.

The package deliberately does not choose a production secret backend. League deployments must supply private credential storage appropriate to the runtime. A production deployment should normally persist only the renewable credential material it needs and keep short-lived access tokens in memory.

Do not commit Nadeo access tokens, refresh tokens, Ubisoft credentials, or authorization headers to this repository. Do not place durable credentials in league JSON, Discord configuration, logs, generated public assets, or ordinary tracked `.env` files.

For local lifecycle testing, `bot/<LEAGUE_ID>/scrim/scripts/bootstrap-nadeo-auth.ts` accepts a `0600` Ubisoft credential file outside the repository, verifies the authenticated account against an explicitly expected Club ID, and writes only the refresh token to a separate `0600` file outside the repository. Delete the temporary Ubisoft credential file after bootstrap. `test-nadeo-room-lifecycle.ts` can then consume and rotate that refresh-token file automatically.

The local files are development conveniences, not the production secret-store design. Testing and production deployments should use isolated credentials and secret stores so a testing deployment cannot reach production resources.
