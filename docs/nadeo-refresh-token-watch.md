# Nadeo refresh-token watch

This is a temporary GitHub Actions test harness for proving that a genuine player-authenticated Nadeo refresh-token chain can remain alive headlessly across repeated rotations.

It is intentionally separate from the bot. If the experiment proves reliable, the rotation logic should move into the long-running bot/backend so GitHub is no longer part of the production credential path.

## What the workflow does

`.github/workflows/nadeo-refresh-token-watch.yml` runs every six hours and can also be triggered manually.

Each run:

1. Reads the current player refresh token from the `NADEO_REFRESH_TOKEN` repository secret.
2. Logs only non-secret JWT metadata when available: audience, expiration timestamp, and remaining lifetime.
3. Calls `POST https://prod.trackmania.core.nadeo.online/v2/authentication/token/refresh` with `Authorization: nadeo_v1 t=<refresh token>`.
4. Validates that a new access token and refresh token were returned and that they are not already expired.
5. Fails closed if the refreshed access token explicitly reports an audience other than `NadeoLiveServices`.
6. Logs the new access/refresh expiration metadata and whether the refresh token actually rotated. Token values are never printed.
7. Writes the returned refresh token to a protected temporary runner file.
8. Uses GitHub CLI to replace the `NADEO_REFRESH_TOKEN` repository secret with the returned refresh token.
9. Deletes the temporary handoff file.

The workflow rotates four times per day instead of waiting until the reported refresh-token expiration. That gives the test many opportunities to prove that the rotated token chain remains valid while still producing negligible authentication traffic.

## Important access-token distinction

The approximately one-hour access token and the longer-lived refresh token serve different purposes.

The access token may continue to be used by a client until its own expiration. The refresh-token watch does not need to retain that access token. Its sole job is to preserve the renewable refresh-token chain. A future bot implementation can cache the current access token for its useful lifetime and invoke the same refresh mechanism when renewal is required.

It is therefore not necessary for this workflow to wait for the initial access token to expire before the first refresh. If the test specifically wants to observe the original access token for its full lifetime, seed the repository secret and simply allow the next scheduled run to occur later rather than manually triggering an immediate rotation.

## Required repository secrets

Do not commit or paste either value into source, workflow YAML, issues, logs, or chat.

### `NADEO_REFRESH_TOKEN`

The current genuine player-level Nadeo refresh token. Seed this once with the newly collected token. The workflow replaces this secret after every successful refresh.

### `NADEO_SECRET_ROTATOR_TOKEN`

A GitHub fine-grained personal access token used only to update the `NADEO_REFRESH_TOKEN` repository secret.

Restrict it to this repository and grant the minimum repository permission needed to create/update Actions secrets (`Secrets: read and write`). GitHub's automatically supplied `GITHUB_TOKEN` does not provide the repository-secret mutation capability this rotating-secret design needs.

Keep this credential separate from the Nadeo token. Rotating the Nadeo secret must never overwrite the GitHub rotator credential.

## Test start

After the workflow reaches the repository's default branch:

1. Create `NADEO_SECRET_ROTATOR_TOKEN` in the repository Actions secrets.
2. Collect a fresh genuine player-level Nadeo refresh token without exposing it in logs or chat.
3. Save it as `NADEO_REFRESH_TOKEN` in the repository Actions secrets.
4. Either wait for the next scheduled run or use the workflow's manual dispatch once.
5. Inspect the Actions log for expiration timestamps, remaining lifetime, audience, and `Refresh token rotated: yes/no`.
6. Let the workflow continue across the desired multi-day/two-week test period.

Scheduled GitHub Actions workflows execute from the repository's default branch. While this workflow exists only on a feature branch, it is code-complete but will not begin its scheduled test until that workflow is present on the default branch.

## Success criteria

The experiment is successful if repeated runs continue to:

- receive HTTP success from Nadeo's refresh endpoint,
- return a usable `NadeoLiveServices` access token,
- return a non-expired refresh token,
- persist the newest refresh token without manual intervention, and
- continue doing so beyond the lifetime of the originally seeded refresh token.

No Club writes are performed by this workflow.
