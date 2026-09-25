# Zenith Nadeo Session Bootstrap

Temporary developer-only Openplanet helper used to bootstrap the official `ZenithDLTM` Nadeo credential chain.

## What it does

1. Uses the Trackmania account already logged into the game through Openplanet's `NadeoServices` dependency.
2. Refuses to continue unless the authenticated account ID is the official Zenith account (`d789d7d0-adf8-4fbd-8449-48aa47e61e1d`).
3. Uses the authenticated `NadeoServices` core session to request a `NadeoLiveServices` access + refresh token pair from `/v2/authentication/token/nadeoservices`.
4. Writes the result only to local Openplanet plugin storage as `nadeo-live-refresh-token.json`.
5. Does not print token values to the Openplanet log and does not send them anywhere except Nadeo's own authentication endpoint.

The JSON contains the account ID, audience, short-lived access token, refresh token, and generation timestamp.

## Security / cleanup

The generated JSON contains credentials and should be treated like a password. Do not commit it, upload it, paste it into Discord, or paste it into ChatGPT. After `NADEO_REFRESH_TOKEN_BOOTSTRAP` has been set directly on the `zenith-nadeo-auth` Cloudflare Worker and the rotation path is verified, delete the JSON and remove/disable this helper.

This is reference/bootstrap tooling, not a production Zenith player plugin dependency.
