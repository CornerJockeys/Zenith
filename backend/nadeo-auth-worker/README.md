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

## Storage contract

The Worker stores the current rotating player refresh token at:

`nadeo:player:refresh-token`

On first activation, if KV is empty, the Worker bootstraps from the `NADEO_REFRESH_TOKEN_BOOTSTRAP` Worker secret. After the first successful refresh, the rotated token is written to KV and subsequent runs use KV as the source of truth.

The bootstrap secret is never logged.

## Remaining cutover steps

1. Deploy `zenith-nadeo-auth` with the checked-in KV binding.
2. Set `NADEO_REFRESH_TOKEN_BOOTSTRAP` directly as a Cloudflare Worker secret using ZenithDLTM's current refresh token.
3. Manually invoke/verify one successful rotation and confirm KV now contains the rotated token.
4. Add a cron trigger equivalent to `17 */6 * * *`.
5. Disable the scheduled trigger in `.github/workflows/nadeo-refresh-token-watch.yml` so only the Cloudflare Worker owns the rotating token chain.
6. After multiple successful rotations, remove the old GitHub scheduled refresher and any GitHub secret-rotation credential that existed only for it.

Do not enable both schedulers against the same rotating token chain. Concurrent refresh attempts can invalidate one another.

## Failure behavior

The Worker fails closed when:

- `NADEO_AUTH_STORE` is not bound;
- neither KV nor the bootstrap secret contains a refresh token;
- the current refresh token is already expired;
- Nadeo returns a non-success response;
- the refresh response omits either token;
- a returned token is already expired; or
- the access token explicitly reports an audience other than `NadeoLiveServices`.
