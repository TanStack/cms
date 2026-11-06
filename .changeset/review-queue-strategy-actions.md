---
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': minor
---

The review queue follows each collection's document state strategy. `reviewSnapshot` items carry `review: { label, actions, stranded? }` (type `ChangeSetReview`: the strategy's state label and the actions it offers the caller), and the new `actOnChange({ id, action, publishAt?, reason?, expectedVersion? })` operation (also a `createServerFn` in `@tanstack/cms-api/start`) runs any offered action that doesn't carry a document, such as a custom sign-off, `schedule` or `discard`. The `/review` page shows the label, renders buttons from the offered actions (Approve and Reject only when the strategy offers them), lets reviewers set or clear a change set's publish time, and lists stranded change sets with a **Discard change set** button.

Behavior change: `reviewSnapshot` now also lists stranded drafts (a stranded change set has to be discarded from the queue), and the Approve and Reject buttons follow the strategy's offered actions instead of the caller's `review.decide` permission alone.
