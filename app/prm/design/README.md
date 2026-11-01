# Who Does What: design kit for Claude Code

The design for the CRM example (`examples/crm`), packaged for implementation.

## Install

Copy this folder into the repo at `examples/crm/design/`. Then give Claude Code this prompt:

> Read `examples/crm/design/HANDOFF.md` and restyle the CRM example to match it. Start with the tokens and `AppShell`, then do the shared components, then each route in this order: /people, /people/:id, /events/:id, /ask, /stale. Use `design/reference/*.dc.html` for exact spacing and copy. Don't change data loading or agent behaviour. When you finish, work through the "Done when" checklist and report anything you couldn't meet.

## Contents

| Path                        | What it is                                                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HANDOFF.md`                | The spec: ground rules, colour language, type scale, shell, screen-by-screen layout, accessibility, acceptance checklist                                                      |
| `tokens/theme.css`          | Tailwind v4 `@theme` block (fonts, colours, radii, shadows) plus base styles                                                                                                  |
| `tokens/tokens.json`        | Same values in a form you can drop into a Tailwind v3 `theme.extend`                                                                                                          |
| `tokens/fonts.html`         | Google Fonts links for Bricolage Grotesque, Inter, IBM Plex Mono                                                                                                              |
| `components/ui.tsx`         | Badges (tier, status, confidence), interest and tag chips, talked indicator, hook callout, agent banner, not-in-CRM callout, empty, error and skeleton states, avatar, button |
| `components/PersonCard.tsx` | Headline-first `PersonCard`, `SpeakerRow`, `CitedPersonCard`                                                                                                                  |
| `components/AppShell.tsx`   | Sticky header with Review Queue count, mobile bottom tabs, `PageHeader`, `PageMain`                                                                                           |
| `reference/*.dc.html`       | Canvas markup for each artboard, the source of truth for spacing and copy (see `reference/README.md`)                                                                         |

Colours come from the TanStack design system (light theme). Dark mode is not designed yet.
