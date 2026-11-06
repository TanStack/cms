---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': minor
---

The default document state strategy is now Draft → Pending Review → Approved → Published. A reviewer who holds `review.decide` but not `content.publish` approves a staged change into the new `approved` state (audited as `transitioned`, emitting `review.approved`) without touching the live document; a publisher's `publish` action then applies it (an approved deletion needs `content.delete`), or the scheduler publishes it at its `publishAt`. A reviewer who can publish still approves and publishes in one decision, so apps whose reviewers can publish behave as before. A new submission sends an approved change back to Pending Review. `approveChange` accepts reviewers without `content.publish` (the strategy decides, and core re-checks access for anything that writes live content), and the review page shows them a single **Approve** button and publishers a **Publish** button on approved changes.

Breaking changes:

- The default strategy's labels are `Pending Review` (was `Pending review`) and the new `Approved`; `ReviewState` gains `'approved'`.
- `approveChange` by a reviewer without `content.publish` used to fail with `FORBIDDEN`; it now moves the change to Approved.
- A scheduled or manual publish of an approved change set no longer emits a second `review.approved` (it was emitted at approval).
- `directStrategy().describe()` charts only its own states (Unpublished, Published, Draft); `reviewStrategy().describe()` adds Approved.
