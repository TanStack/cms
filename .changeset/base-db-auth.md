---
'@tanstack/cms-core': patch
'@tanstack/cms-api': patch
---

Support explicit local HTTP session cookies while retaining secure defaults. Use transactions when consuming database-auth invitations, reject disabled invitees and invalid session expirations, and honor stored role overrides when demoting a provider admin. Audit database user creation, invitations, and enable/disable actions and stored role changes.
