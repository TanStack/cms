---
title: Publishing from GitHub Actions
id: publishing
order: 3
description: "Prepare npm packages for Changesets releases from GitHub Actions using npm trusted publishing."
keywords:
  - npm
  - trusted publishing
  - release
  - changesets
---

The release workflow uses Changesets to prepare package versions and publish
them from GitHub Actions. Publishing uses npm trusted publishing through the
OIDC token supplied to the workflow. No long-lived npm token belongs in GitHub
secrets.

## Prepare first publications

npm trusted-publisher settings are attached to an existing npm package. A
package that has never been published first needs an initial publication from
an authorized package maintainer. npm cannot use trusted publishing for that
first publication because the package settings do not exist yet. This
limitation is tracked in the
[npm CLI issue for first-version OIDC publishing](https://github.com/npm/cli/issues/8544).
Keep any one-time maintainer credential out of GitHub Actions and repository
secrets. The initial package publications are maintainer-controlled steps and
are not performed by this workflow.

After the initial version exists, configure its trusted publisher. npm requires
the first successful trusted publish within two days of creating the
configuration, so coordinate the setup and release run accordingly.

## Configure npm trusted publishers

Configure a trusted publisher on npm for each existing package that can be
included in the next release. The npm publisher settings must match these
values:

| npm setting | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization or user | `TanStack` |
| Repository | `cms` |
| Workflow filename | `release.yml` |
| Environment | `npm-publish` |
| Permission | Allow `npm publish` |

The trusted publisher is configured separately on each npm package. Before
enabling a branch, create the GitHub Actions environment named `npm-publish`
and configure required reviewers. Enable **Prevent self-review** so the person
who starts the run cannot approve it. Restrict the environment's deployment
branches to `main`, `alpha`, `beta`, and `rc`. Disable administrator bypass so
administrators also need reviewer approval. Configure the environment before
referencing it in a release run because the workflow waits for its protection
rules before starting the release job.

Review `pnpm changeset status` for the prepared version plan. Then run
`pnpm run check:unpublished-packages` to compare each non-private workspace
package's exact local version with npm. The command lists every version absent
from npm that `changeset publish` may select, including packages outside the
current Changesets plan. Configure trusted publishing for every listed package
before enabling the branch because a release can publish packages one at a
time. This command only reports package versions and does not publish them.

Once the required package settings are in place, enable only the branch whose
release plan you reviewed. Set its repository Actions variable to lower-case
`true` using the matching name below.

| Release branch | Actions variable |
| --- | --- |
| `main` | `NPM_PUBLISHING_ENABLED_MAIN` |
| `alpha` | `NPM_PUBLISHING_ENABLED_ALPHA` |
| `beta` | `NPM_PUBLISHING_ENABLED_BETA` |
| `rc` | `NPM_PUBLISHING_ENABLED_RC` |

GitHub Actions compares these values case-insensitively, so any casing of
`true` enables that branch's release job. An absent value or any other value
keeps that branch disabled. Separate variables prevent approval of one branch's
Changesets plan from also admitting a release from another branch. The
`npm-publish` environment requires a fresh reviewer approval for every release
run, including later commits pushed to an enabled branch. Review the run's ref,
commit, and Changesets plan before approving it. The release job's build and
version commands run only after this approval.

To pause publishing for a branch, set its variable to `false` and cancel
queued or active Release workflow runs for that branch. Changing the variable
does not stop a run that is already active. A cancelled run may already have
published some packages, so inspect npm versions and dist-tags before retrying
the release.

## Release flow

The release workflow runs on pushes to `main`, `alpha`, `beta`, and `rc`. It
first runs the full test suite and packed-consumer install test. The release
job then builds packages and runs Changesets. Changesets opens or updates the
version pull request when pending changesets exist. After that pull request is
merged, the next workflow run publishes the prepared versions.

The workflow grants `id-token: write` only to the release job. npm trusted
publishing exchanges that GitHub Actions identity for a short-lived publish
credential. The workflow is restricted to the `TanStack` repository owner and
each release job is gated by the variable matching its branch and by the
`npm-publish` environment's required reviewers. Release runs are serialized
per ref, and a newer push does not cancel an active run, allowing a multi-package
publish to finish.

## Prerelease versions

When `.changeset/pre.json` is present in prerelease mode, Changesets prepares
prerelease versions. A package with no regular release can be published under
`latest` while it only has prerelease versions. npm also assigns `latest` on a
package's first publication, even when the publish command requests a
prerelease dist-tag. Review the generated versions and actual registry
dist-tags before enabling a release that is expected to provide stable package
versions. A prerelease does not satisfy a downstream peer dependency that
requires an exact stable version.
