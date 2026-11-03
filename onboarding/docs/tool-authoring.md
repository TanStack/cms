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
    execute: (args, ctx) => {
      ctx.setValue('teamIds', args.teamIds)
      return args
    },
  },
})

registerTool({
  name: 'set_interests',
  description: 'Set interests',
  parameters: z.object({ interests: z.array(z.string()).min(1) }),
  execute: (args, ctx) => {
    ctx.setValue('interests', args.interests)
    return args
  },
})
```

`execute` gets `{ values, setValue, setValues }`. Write collected values through
`setValue` / `setValues`, because the return value is only reported back to the
model. `parameters` can be a Standard Schema (Zod 4, Valibot, ArkType) or plain
JSON Schema. For remote providers it is converted to JSON Schema in the
browser.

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
