---
name: select-cms-starter
description: Select the correct TanStack CMS example starter app for a build request, using the repo's starter catalog and decision flowchart. Use before starting any new CMS-based app, site, or feature build.
---

# Select a CMS starter

## Inputs

- The build request, in the requester's own words.
- `starters/catalog.json` in this repo (and `starters/ARCHITECTURE.md` for the full decision flowchart and seam definitions). If `starters/catalog.json` is missing, stop and report that: do not select from directory names or memory.

## Procedure

1. Restate the request as four signals before consulting the catalog:
   - audience: developer, non-developer (`smb-non-dev`), or both
   - primary job, in the requester's own words
   - transactional shape: does money move? are there members, customers, or tenants?
   - host: does an app or site already exist that this must live inside?
2. Walk the decision flowchart in order (Q1–Q13 in `starters/ARCHITECTURE.md` / `docs/getting-started/choosing-a-starter.md`, hardest-to-retrofit first).
   Record the answer and the evidence for it at each question. First Yes is the
   base starter; later Yeses are composed patterns, recorded, not dropped.
3. Build the candidate set from catalog entries whose `useWhen` covers the
   primary job. If the request names an existing app, the existing-app starter
   (`existing-app`, #3) is always a candidate.
4. Apply each candidate's `doNotUseWhen`. Standing neighbour rules:
   - members + email + paywall beats "blog" (`editorial-publication` #6 over `personal-blog` #5)
   - a real team with permissions and approvals beats "personal app" (`team-ops` #11 over `contact-cards` #10)
   - many sites from one instance pulls in `multi-tenant-fleet` (#9)
   - adding to a running app beats greenfield (`existing-app` #3 over the content class)
   - a banner app is never a pick: #10 lands on `contact-cards`, #12 lands on
     `runtime-tables`. `prm` and `data` are reference entries only.
5. Check the survivor's `requires` against what is available, and its `status`.
   - If `status` is not `exists`, report: "the right starter is `<id>`, and it
     does not exist yet (`status: <status>`) — this is a build task, not a
     starting point." Do not silently substitute a different starter.
6. Apply mode overlays if the request calls for them: `headless-api` (#1) when
   other apps or agents consume the data purely over API/MCP; `admin-only` (#2)
   for parts run entirely from the canned admin.

## Output — always state all of this

- The pick: starter id and path.
- The signals that decided it (the four signals, plus the flowchart path taken).
- Any composed patterns (later Yeses) and any mode overlay applied.
- The pick's `scopeOut` items that the request might have expected — named
  explicitly, so an absent feature is not later mistaken for a bug.
- If unresolved: the surviving candidates and the single discriminating
  question that separates them. Do not guess.

## No-guessing rule

Zero candidates, or more than one after exclusions, is a catalog gap, not a
judgement call. Surface the candidates and the discriminating question, and —
once answered — write the answer back: add it to the losing entry's
`doNotUseWhen` (or the winner's `useWhen`) in `starters/catalog.json` in the
same change, so the next selection does not hit the same ambiguity.

## Hard rules

- Never select a banner app (PRM `prm`, Data `data`) as a starting point.
- Never select a mode (`headless-api` #1, `admin-only` #2) instead of a class, except when the request is
  only a backend or only the canned admin (flowchart Q3/Q4).
- Never treat a starter's `scopeOut` as work to do unasked.
- The pick and its rationale go in the first summary of work. The rationale is
  part of the deliverable.
