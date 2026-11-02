# Tool authoring guide (draft)

App tools should match the shape of **system tools** so the optional
`@tanstack/onboarding-ai` turn runner can treat them uniformly.

## System tools (v0)

| Name | Purpose |
| --- | --- |
| `get_flow_state` | Inspect step / progress / collected summary |
| `set_field` | Write a Form/control value |
| `validate` | Whole-flow validation by default; optional `namespace` |
| `advance_step` | Advance when valid |
| `go_back` | History back |
| `skip_optional_step` | Skip `optional` steps |
| `complete_flow` | Finish the flow |

## App tool shape

```ts
type OnboardingToolDef = {
  name: string
  description: string
  parameters?: unknown // Standard Schema / Zod later
}
```

Register on a control with an **explicit** `tool:` block (no auto-derive):

```ts
registerControl('sports.teamPicker', {
  schema: /* … */,
  tool: {
    name: 'set_favorite_teams',
    description: 'Set the user\'s favorite teams from the allowed list',
    parameters: /* … */,
  },
})
```

## Prompt extension

Apps extend the base system prompt with `prepend` / `append` on the flow
(and optionally per step). Do not replace the base prompt in v0.
