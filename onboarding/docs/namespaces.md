# Namespaces & canned sections (draft)

Flows may **merge canned onboarding sections** (e.g. account pack + interests
pack). Each step can declare a `namespace` string id.

## `validate` behavior

- **Default:** validate the **whole flow**.
- **Scoped:** `validate({ namespace: 'interests' })` or
  `validate({ namespace: ['account', 'interests'] })`.

This lets an LLM (or UI) check one section after merging packs without failing
unrelated sections still in progress.
