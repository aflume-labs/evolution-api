# Rolling back an Evolution release

The deployment unit is the Linux AMD64 image identified by its registry digest.
Each release job publishes a commit tag and records the digest in the job summary.
Save the old digest before updating. Keep both versions available in the registry.

## Before the switch

1. Confirm that the target and rollback images support the current PostgreSQL schema and session state. Do not roll back across an incompatible migration. Never remove a pause flag to make a release fit.
2. Back up the database. Record a test session's connection state, the API container identity, and the PostgreSQL and Redis container identities and start times. Keep identifiers and credentials out of public logs.
3. Use an isolated staging stack first. Keep its existing volumes, networks, authentication settings, license and data stores. Freeze changes to the test session during the check.

## Switch or roll back

1. In the Compose resource set the API image to the desired GHCR reference including `@sha256:…`. Use `pull_policy: missing`, without a build context.
2. Save the configuration without deploying the full stack. Use the individual API container's **Start / Redeploy** action with pull enabled and rebuild disabled. On Coolify 4.7.13 this is the service application's start endpoint with `latest=true` and `force=false`. A plain restart keeps the existing image.
3. Verify the running revision, API readiness and license status. Compare PostgreSQL and Redis start times and identities. Check that the same paired test instance returns to open without a QR request. For an intentionally paused session, confirm that it stays paused until explicitly resumed.
4. Repeat steps 1–3 with the saved previous digest to demonstrate rollback. If a container or session fails a check, stop the rollout and retain the event timestamps for diagnosis. Do not delete or recreate sessions or data volumes.

The offline CI fixture verifies retention of credentials across container replacement.
A live pairing check requires a dedicated test account in the deployment environment.
