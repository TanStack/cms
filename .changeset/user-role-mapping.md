---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': minor
'@tanstack/cms-store-postgres': minor
---

User→role mapping (provider-agnostic) and an optional DB-driven auth provider.

- A stored user→role mapping (`user_roles`) ties an external identity (stable id and/or email) to a CMS role with optional collection scope. Opt in with `defineCms({ auth: { roleMapping: 'fallback' | 'override' } })`: identity stays bring-your-own via `getUser`, and the CMS resolves the role after it. Admin ops (`listUserRoleMappings`, `setUserRole`, `removeUserRole`) are gated on `settings.manage` and back a new "Who has access" view in the admin Settings screen.
- An optional, opt-in DB-driven auth provider, `createDbAuth({ secret })`, that owns a user table (`auth_users`) and satisfies the `auth.getUser` contract with a signed-cookie session. Supports create/invite, sign-in verification, and disable. Passwords are hashed with scrypt from `node:crypto` (no new dependency); only salted hashes are stored. The default BYO-auth flow and dev fallback are unchanged — nothing activates unless an app opts in.
- Adds one SQLite migration and one Postgres migration for the two tables; all storage adapters implement the new methods and the shared conformance suite covers them.

- Generalize the audit log to include admin actions, expose it in Settings, and record API key creation and revocation without storing credentials.
