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
