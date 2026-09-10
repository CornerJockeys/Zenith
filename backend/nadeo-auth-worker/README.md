# Nadeo Auth Worker

This Worker is the staged replacement for the scheduled GitHub Actions refresh-token watcher.

## Why this exists

The Nadeo refresh-token chain is production runtime state, not CI state. The Worker keeps the scheduler on Cloudflare and stores the rotating refresh token in a small mutable KV namespace instead of rewriting a GitHub repository secret every six hours.

D1 is not required for this worker.

## Storage contract

Bind a Cloudflare KV namespace as `NADEO_AUTH_STORE`.

The Worker stores the current rotating player refresh token at:

`nadeo:player:refresh-token`

On first activation, if KV is empty, the Worker can bootstrap from the `NADEO_REFRESH_TOKEN_BOOTSTRAP` Worker secret. After the first successful refresh, the rotated token is written to KV and subsequent runs use KV as the source of truth.

The bootstrap secret is never logged.

## Cutover checklist

1. Create a dedicated Cloudflare KV namespace for Nadeo auth state.
2. Add the namespace to `wrangler.jsonc` as binding `NADEO_AUTH_STORE`.
3. Copy the current `NADEO_REFRESH_TOKEN` value into the Worker secret `NADEO_REFRESH_TOKEN_BOOTSTRAP`.
4. Deploy the worker without a cron trigger and verify deployment succeeds.
5. Add a cron trigger equivalent to the existing schedule, currently `17 */6 * * *`.
6. Verify one scheduled rotation succeeds and that KV now contains the rotated token.
7. Disable the scheduled trigger in `.github/workflows/nadeo-refresh-token-watch.yml` while retaining `workflow_dispatch` temporarily as rollback tooling.
8. After the Worker has completed multiple successful rotations, remove the GitHub scheduled refresher and its secret-rotation token.

## Failure behavior

The worker fails closed when:

- `NADEO_AUTH_STORE` is not bound;
- neither KV nor the bootstrap secret contains a refresh token;
- the current refresh token is already expired;
- Nadeo returns a non-success response;
- the refresh response omits either token;
- a returned token is already expired; or
- the access token explicitly reports an audience other than `NadeoLiveServices`.

The existing GitHub scheduled workflow remains active until the Cloudflare path is proven. Do not enable both schedulers against the same rotating token chain after cutover; concurrent refresh attempts could invalidate one another.
