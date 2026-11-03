## Merged sections

`mergeOnboardingFlows` joins canned flows into a single wizard. Every step keeps its `namespace` (`account` or `interests`), so validation can be scoped: `validate({ namespace: 'account' })` checks only the account fields, and the model's `validate` tool can do the same in the middle of a conversation.

<!-- @source flows/merged.ts -->

The sections are the same flows the other two pages use, unchanged. The chat step still calls the model through the server function shown on the product page.

<!-- @source flows/account.ts -->

<!-- @source flows/product.ts -->
