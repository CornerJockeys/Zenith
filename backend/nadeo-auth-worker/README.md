# Zenith Nadeo Auth Worker

This Worker owns Zenith's rotating Nadeo refresh-token chain. The scheduler runs on Cloudflare and stores mutable auth state in KV instead of treating GitHub Actions as production runtime state.

## Production resources

- Worker: `zenith-nadeo-auth`
- KV binding: `NADEO_AUTH_STORE`
- KV namespace ID: `e8c41e81b3ec46839b44b3c000da3397`
- Nadeo account: `ZenithDLTM`
- Nadeo account ID: `d789d7d0-adf8-4fbd-8449-48aa47e61e1d`
- Zenith Club ID: `146241`

The IDs above are public deployment identifiers. Credentials, passwords, access tokens, and refresh tokens must never be committed.

## Production state

The Cloudflare Worker is the active owner of the rotating refresh-token chain.

- Schedule: `17 */6 * * *`
- Rotation cadence: every six hours at minute 17 UTC
- Stored KV key: `nadeo:player:refresh-token`
- Legacy GitHub refresh workflow: manual-only; it must not be scheduled concurrently with the Cloudflare Worker

The initial bootstrap rotation has been verified and KV contains the active rotating refresh token. The temporary HTTP bootstrap endpoint is not part of the production Worker.

## Storage contract

The Worker reads the current refresh token from:

`nadeo:player:refresh-token`

After each successful Nadeo refresh, the returned refresh token replaces the previous value at the same KV key. The Worker never logs refresh-token values.

`NADEO_REFRESH_TOKEN_BOOTSTRAP` is only a fallback for an empty KV store during an explicit recovery/bootstrap operation. It is not required during normal production operation once KV contains the current token.

## Recovery

If the KV token chain is ever lost or intentionally reset:

1. Disable the Cloudflare cron before attempting recovery.
2. Obtain a fresh `NadeoLiveServices` refresh token for the ZenithDLTM account using the approved bootstrap process.
3. Set `NADEO_REFRESH_TOKEN_BOOTSTRAP` directly as a Cloudflare Worker secret.
4. Perform one controlled rotation and confirm KV contains the new `nadeo:player:refresh-token` value.
5. Remove the temporary bootstrap secret and restore the Cloudflare cron.

Do not run the Cloudflare scheduler and the legacy GitHub refresher against the same rotating token chain at the same time. Concurrent refresh attempts can invalidate one another.

## Failure behavior

The Worker fails closed when:

- `NADEO_AUTH_STORE` is not bound;
- neither KV nor the bootstrap secret contains a refresh token;
- the current refresh token is already expired;
- Nadeo returns a non-success response;
- the refresh response omits either token;
- a returned token is already expired; or
- the access token explicitly reports an audience other than `NadeoLiveServices`.
