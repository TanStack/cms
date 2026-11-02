## Summary

<!-- Describe what this PR changes and why. -->

## Starter & Documentation Checklist

If this PR adds or modifies a starter in `starters/`, a banner app (`app/prm`, `app/base`), or starter documentation:

- [ ] Catalog entry in `starters/catalog.json` added or updated in the same change as the starter change (`pnpm test:starters`)
- [ ] Starter README follows the per-starter template, with run and acceptance test commands verified from a fresh checkout
- [ ] `starters/README.md` table (via `pnpm tsx scripts/verify-starters.ts --write`) and repo root `README.md` starters section updated if ids or statuses changed
- [ ] `docs/getting-started/choosing-a-starter.md` and `.claude/skills/select-cms-starter/SKILL.md` still match the Q1–Q13 flowchart (no silent divergence)
- [ ] Banner reference pages (`docs/starters/prm.md`, `docs/starters/data.md`) and in-app `SCOPE.md` notes updated if a `scopeProvenance` tag changed
- [ ] No prose anywhere calls a starter by a reserved banner app name (`PRM` or `Data`)
