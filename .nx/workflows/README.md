# Nx Cloud (remote cache + distributed execution)

**Status: connected.** `nx.json` carries `nxCloudId`, the
`NX_CLOUD_ACCESS_TOKEN` secret is set, and `coverage.yml`'s **Warm Coverage
Cache** job on `main` populates the remote cache. So:

- **Remote cache is live** — unchanged projects restore from the remote cache
  instead of re-running. This is what makes the Coverage job's merge-base re-run
  near-free (its task hashes are populated by the Warm Coverage Cache job on
  `main`).
- **Distribution is on for the `Test` job** — `pr.yml` wraps `test:pr` in
  `nx-cloud start-ci-run --distribute-on` + `stop-all-agents`, fanning the
  PGlite-heavy affected graph across the agents allocated in
  `dynamic-changesets.yaml` (3/6/10 by changeset size).

## Why it mattered

The PR **Coverage** job runs the affected suite **twice** — once on the PR head
and once on the merge base (`scripts/coverage-check.mjs` diffs them as a
regression gate). Before connecting there was no remote cache, so the base run
fully re-executed — doubling the Coverage job and, because it runs `main`'s
code, letting a flake on `main` fail an unrelated PR. The remote cache turns
that base run into cache restores.

## Follow-up: distribute the `Coverage` job too

Not yet done. The Coverage head run is a clean `nx run-many`, but the merge-base
step does a mid-job `git checkout --detach $NX_BASE` + re-run, which doesn't
compose with a single `start-ci-run` the way the `Test` job's straight
`nx affected` does. The remote cache already covers that base run, so
distributing Coverage is a smaller, separate win — wire it only after
confirming the base step still restores from cache under distribution.

## How it was connected (maintainer reference)

```shell
npx nx-cloud onboard connect-workspace --org=<tanstack-nx-cloud-org-id> --write-config
```

Writes the **public** `nxCloudId` into `nx.json` and prints a CI access token,
which is stored as the `NX_CLOUD_ACCESS_TOKEN` GitHub Actions secret (never in
chat or a committed file).

## Gotcha

`nx-cloud start-ci-run` requires the connected workspace + a valid token; it
errors if the token is ever unset. Keep the secret in place for as long as the
`start-ci-run` step is in `pr.yml`.
