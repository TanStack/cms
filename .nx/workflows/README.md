# Activating Nx Cloud (remote cache + distributed execution)

This repo is **wired for** Nx Cloud but **not yet connected**. Both
`.github/workflows/pr.yml` and `coverage.yml` already pass
`NX_CLOUD_ACCESS_TOKEN`, every `test*`/`build` target is `cache: true` with its
outputs declared (see `nx.json`), and `coverage.yml` runs a **Warm Coverage
Cache** job on `main`. What's missing is the connection itself.

## Why it matters

The PR **Coverage** job runs the affected suite **twice** — once on the PR head
and once on the merge base (`scripts/coverage-check.mjs` diffs them as a
regression gate). The base run is *designed* to be near-free Nx Cloud cache
restores (its task hashes were populated by the Warm Coverage Cache job on
`main`). **Without a connected workspace there is no remote cache, so the base
run fully re-executes** — doubling the Coverage job and, because it runs
`main`'s code, letting a flake on `main` fail an unrelated PR. Connecting fixes
both; distribution then fans the PGlite-heavy suite across agents (helps the
`Test` job too).

## One-time connect (needs an Nx Cloud account — maintainer action)

```shell
# From the repo root, on a clean branch:
npx nx-cloud onboard connect-workspace --org=<tanstack-nx-cloud-org-id> --write-config
```

This creates the workspace and writes `nxCloudId` into `nx.json` (the id is
**public** — safe to commit). It also prints a **CI access token** (secret).

Set the token as a GitHub Actions secret — **never paste it into chat or a
file**:

```shell
gh secret set NX_CLOUD_ACCESS_TOKEN --repo TanStack/cms --body '<token>'
# or an org-level secret scoped to this repo
```

## One-commit activation (safe to apply the moment the two above exist)

1. `nx.json` gains `"nxCloudId": "<id>"` (done automatically by `--write-config`).
2. In `.github/workflows/pr.yml`, add distribution to the **Test** and
   **Coverage** jobs, right after `Setup Tools`:

   ```yaml
   - name: Start CI run
     run: npx nx-cloud start-ci-run --distribute-on=".nx/workflows/dynamic-changesets.yaml" --stop-agents-after="test:pr"
   ```

   and, as the last step of each job:

   ```yaml
   - name: Stop agents
     if: ${{ always() }}
     run: npx nx-cloud stop-all-agents
   ```

   (Model: `TanStack/form/.github/workflows/pr.yml`.)
3. Optionally simplify the Coverage job: once the base run restores from cache,
   the explicit "Coverage for the merge base" re-execution collapses to restores
   — keep `coverage-check.mjs`, it just gets its base numbers from cache.

## Do NOT add `start-ci-run` before connecting

`nx-cloud start-ci-run` requires a connected workspace + valid token; adding it
while the token is empty errors on **every** PR. The
`dynamic-changesets.yaml` file alongside this README is inert until that line is
added, so it is safe to land now.
