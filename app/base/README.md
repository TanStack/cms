# TanStack Base

A self-hosted coffee-shop database appliance built with TanStack Start, CMS, DB,
and optional AI. Base lives in `app/base`; the library demonstrations remain in
`examples/`.

## Start locally

From this directory:

```sh
docker compose up --build
```

Open **http://127.0.0.1:3000**. The first-run screen creates your owner account.
The coffee shop is already seeded; choose **Agent → Shop setup** to inspect the
schema and accept your shop preferences. No AI API key is required.

For development, from the repository root:

```sh
pnpm install
pnpm --filter base dev
```

Use one server process per data volume. SQLite, uploads, and the generated
session-signing secret persist under `CMS_DATA_DIR` (default `.data`). The Docker
volume mounts this directory at `/data`. Rebuilds and restarts preserve changes.
The default Compose configuration binds only to host loopback.

## Explore the demo

- **Shop:** collection viewers backed by TanStack DB live queries. Use **Content**
  to create, edit, publish, or delete records.
- **Agent → Shop setup:** guided coffee-template onboarding. Expand **Show me what
  you built** to inspect fields, the low-stock comparison, and report definition.
- **Agent → On-demand trends:** run a deterministic report for October 10, 2026.
  Oat-milk latte sales are **40% above** their trailing daily baseline. House beans
  are low on stock. Pairings count receipts containing both products.
- **Submit for review:** recomputes a snapshot and sends it to **Review**. Approve
  to publish the report at `/r/coffee-trends-2026-10-10`; reruns create revisions
  of the same report after approval. Rejected previews never alter the live report.

The seed has 35 days of **daily aggregate receipts**, not individual customer
transactions. New sales can use real receipt line items. Revenue uses integer
USD cents; dates and report windows use UTC. A report compares its final seven
days to the preceding 28 days and flags increases of at least 30%. Missing early
history and zero baselines are reported explicitly. Saved reports are snapshots;
they do not update automatically when records change.

## Users and passwords

Authentication uses the CMS database auth provider: scrypt password hashes and
HttpOnly, SameSite cookies signed with a random secret. Owner setup is available
only while the user table is empty. There is no public signup.

In **Settings → Users**, an admin can create an account with a password, or omit
the password to generate an invitation token. Give the token to the user directly;
they enter it at `/accept-invite` and choose a password. Tokens expire after seven
days and can be consumed only once. Base sends no email.

Use **Access** in Settings to override a user's role by email or user ID:

- **admin:** shop setup, users, API keys, and all content operations.
- **editor:** content CRUD and report approval.
- **viewer:** reads and report previews; cannot save or approve changes.

Disabling a user blocks existing sessions on their next request. Signing out
clears the current browser cookie. Sessions expire after seven days; v0 does not
maintain a per-device session list. Role/scope changes apply on the next request.
Avoid disabling or demoting your only administrator.

Set `CMS_AUTH_SECRET` to at least 32 random characters if you manage secrets
externally. Otherwise Base creates `/data/auth-secret` with private file
permissions. Preserve it with backups. Replacing it invalidates all cookies.
Local HTTP uses cookies without `Secure`; HTTPS deployment uses secure cookies.

API keys are created in Settings and continue to authenticate the CMS HTTP/MCP
surfaces. Restrict each key's role and collection scope to its intended use.
Trends require read access to products, sales, inventory, and shop settings;
saved reports also require access to reports.

## Deploy on a Mac Mini with Tailscale

Install Docker on the Mini and Tailscale on the phones, tablets, and computers
that need access. Enable MagicDNS and HTTPS certificates in your tailnet.
Create a Tailscale enrollment key and configure your tailnet policy to allow
only the intended devices/users to reach this appliance's HTTPS service.

Copy `.env.example` to `.env`, set `TS_AUTHKEY`, and set `BASE_ORIGIN` to the exact
HTTPS origin for the appliance, for example:

```dotenv
TS_AUTHKEY=your-enrollment-key
BASE_ORIGIN=https://tanstack-base.your-tailnet.ts.net
```

The hostname may receive a suffix if another node already uses `tanstack-base`.
Check the Tailscale admin console and update `BASE_ORIGIN` if necessary.
Stop the localhost configuration before switching:

```sh
docker compose down
docker compose -f compose.tailnet.yaml up --build -d
```

The app shares the Tailscale sidecar's network namespace and listens on loopback.
Serve proxies HTTPS to the app. No backend host port is published and Funnel is
disabled. Tailscale controls network access; **database accounts still handle
sign-in and roles**. Open the tailnet URL and create the owner account promptly
on the first launch. Verify sign-in from a second enrolled device.

The configuration follows the [official Tailscale Docker guide](https://tailscale.com/blog/docker-tailscale-guide).
Both deployment files use the same `tanstack-base` Compose project and data volume.
Run only one configuration at a time.

## Optional AI

Set `ANTHROPIC_API_KEY` in `.env` and recreate the app container to enable the
Sonnet-class general agent. Scripted onboarding and deterministic reports still
work without it. The agent exposes the same report tools as HTTP/MCP; content
writes are staged for review. Provider calls leave this machine and incur the
provider's charges. V0 does not include a spend router or local-model fallback.

## Update, back up, and restore

Update a local checkout with `git pull`, then rebuild your active configuration:

```sh
docker compose up --build -d
# Or: docker compose -f compose.tailnet.yaml up --build -d
```

For a simple v0 backup, stop Base before copying the data volume:

```sh
mkdir -p backups
chmod 700 backups
docker compose stop base
docker compose run --rm --no-deps -T base tar -C /data -czf - . > backups/base-data.tgz
docker compose start base
```

Use the same `-f compose.tailnet.yaml` flag on every command for a tailnet
installation. Protect the archive: it contains shop data, password hashes,
API-key hashes, and the signing secret. Back up the Tailscale state volume
separately if you also want to preserve the appliance's node identity.

To restore, stop Base, restore `base-data.tgz` into an **empty** data volume
owned by UID 1000, and start Base. Restore the entire directory, including the
SQLite WAL/SHM files if present, uploads, and `auth-secret`. Do not copy only a
running `cms.db` file. Check health, sign-in, and a saved report after restoration.

For lost owner credentials, use the included `recover-owner.mjs` from an offline
maintenance container; see its usage below. Recovery resets the named existing
account, restores its admin role, removes role overrides, and rotates the signing
secret to invalidate existing cookies. Supply the new password through stdin:

```sh
docker compose stop base
read -s BASE_RECOVERY_PASSWORD
printf '%s' "$BASE_RECOVERY_PASSWORD" | docker compose run --rm --no-deps -T base \
  node scripts/recover-owner.mjs owner@example.com
unset BASE_RECOVERY_PASSWORD
docker compose start base
```

If `CMS_AUTH_SECRET` is supplied externally, rotate that value yourself as part
of recovery. Recovery is a local maintenance action, not an HTTP endpoint.

## V0 and roadmap

V0 includes seeded collections, DB auth, generic routes, scripted onboarding,
manual deterministic trends, CMS review/revisions, SQLite persistence, and
Docker/Tailscale deployment. Schemas are fixed code; navigation and report
snapshots are data. This is the Base distribution, consuming the CMS libraries.

Deferred: blank reset UI, arbitrary schema creation/migration ceremonies,
Postgres graduation, cron/standing analyses, NL query/code generation, learned
skills, eject interview/CLI, faceted-search UI, advanced charts, model routing,
MFA, automated email, password-reset UI, and a backup scheduler.

## Checks

From the repository root:

```sh
pnpm --filter base test:lib
pnpm --filter base test:types
pnpm --filter base test:oxlint
pnpm --filter base build
pnpm --filter base exec playwright install --only-shell chromium
pnpm --filter base test:e2e
pnpm --filter base test:docker  # requires a running Docker engine
```

Browser tests use an isolated database under `node_modules/.e2e-data` on port 3035. Unit tests use temporary databases. Neither alters your shop data.

The Docker smoke check builds the production image and tests first-run auth,
report approval, restricted reads, restarts, and backup/restore using disposable
containers and volumes. Set `BASE_DOCKER_IMAGE` to reuse an existing test image.
