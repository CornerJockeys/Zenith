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

`NadeoLiveServicesClient` accepts either a temporary static access token or a `NadeoAccessTokenProvider`. Renewable deployments should use `NadeoRefreshTokenProvider`, which exchanges a refresh token at the Nadeo core authentication endpoint, caches only the short-lived access token in memory, serializes concurrent refreshes, and can persist a rotated refresh token through injected callbacks.

The package deliberately does not choose a durable secret backend. League deployments must supply `readRefreshToken` and, where rotation is supported, `writeRefreshToken` using an encrypted/private secret store appropriate to the runtime.

Do not commit Nadeo access tokens, refresh tokens, Ubisoft credentials, or authorization headers to this repository. Do not place durable refresh tokens in league JSON, Discord configuration, logs, or generated public assets.

For local lifecycle testing, `bot/<LEAGUE_ID>/scrim/scripts/test-nadeo-room-lifecycle.ts` can read a refresh token from a private file outside the repository and rotate that file in place with owner-only permissions. That local file is a test convenience, not the production secret-store design.
