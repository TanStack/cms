# Tool authoring guide

App tools should match the shape of **system tools** so
`@tanstack/onboarding-ai` can treat them uniformly.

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
import { registerControl, registerTool } from '@tanstack/onboarding-core'
import { z } from 'zod'

registerControl({
  id: 'sports.teamPicker',
  schema: z.array(z.string()).min(1),
  tool: {
    name: 'set_favorite_teams',
    description: 'Set the user\'s favorite teams from the allowed list',
    parameters: z.object({ teamIds: z.array(z.string()).min(1) }),
    execute: (args) => args,
  },
})

registerTool({
  name: 'set_interests',
  description: 'Set interests',
  parameters: z.object({ interests: z.array(z.string()).min(1) }),
  execute: (args) => args,
})
```

Pair React UI with `registerControlUI('sports.teamPicker', TeamPicker)`.

## Prompt extension

```ts
defineOnboarding({
  systemPrompt: {
    prepend: 'Persona…',
    append: 'Domain glossary…',
  },
  // …
})
```

Apps **extend** the base prompt; they do not replace it in v0.
