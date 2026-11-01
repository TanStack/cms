# Who Does What: design handoff for Claude Code

You are restyling the CRM example (`examples/crm`, branded "Who Does What") to match the design on the Claude Design canvas. The routes, data model and agent behaviour stay as they are. This is a visual and structural pass: layout, tokens, shared components, and a few states the current UI is missing.

Read this file first, then `tokens/theme.css`, then `components/`. Use `reference/*.dc.html` when you need exact spacing or copy. Those files are canvas markup: ignore `<x-dc>`, `<sc-for>`, `<sc-if>`, `{{holes}}` and the `<script type="text/x-dc">` block. The inline styles are the source of truth for sizes and colours.

## Ground rules

1. **Headline first, name second.** Every person card, row and citation leads with the avatar and the headline (Bricolage, bold). The name comes after it in smaller Inter, with the organisation and location. Never sort alphabetically by default.
2. **Every fact shows its source.** Use `ConfidenceBadge` for every enriched field. A field with no source says so in plain text ("no source — added by Jack", "no source — inferred").
3. **Inferred = dashed purple outline.** Use the `plum` outline for anything a machine guessed: interest chips and the LOW / INFERRED confidence badge. Don't use it anywhere else.
4. **Agents propose, humans approve.** The Review Queue pill in the header always shows the live count. Agent banners always end with a link to Review.
5. **Never guess.** The "Not in CRM (Name)" callout replaces any answer that would need data the CRM doesn't have.
6. **Privacy.** No email or phone fields anywhere. Public links only: Website, GitHub, LinkedIn, Bluesky. The X handle shows as a fact and is never linked as a source.
7. **Works without AI.** When no AI provider is configured, show the neutral `AgentBanner` "AI isn't configured" variant and disable the Snoop, Enrich and Refresh buttons with a tooltip. Everything else must still work.

## Stack assumptions

- React with TanStack Router file routes, as in the example today.
- Tailwind CSS v4. `tokens/theme.css` is an `@theme` block: import it after `@import "tailwindcss";`. If the example uses Tailwind v3, port the same values into `tailwind.config` `theme.extend`. The names in `tokens/tokens.json` map one-to-one.
- Fonts: Bricolage Grotesque, Inter and IBM Plex Mono from Google Fonts (see `tokens/fonts.html`).
- No new runtime dependencies. Icons are inline stroke SVGs. If the example already ships `@phosphor-icons/react`, use it instead (regular weight, 16–20px).

## Colour language (replaces the current Tailwind defaults)

| Old baseline                   | New token                                                    | Meaning                                       |
| ------------------------------ | ------------------------------------------------------------ | --------------------------------------------- |
| `bg-stone-*` page              | `bg-paper`                                                   | page ground                                   |
| white cards                    | `bg-surface border-line shadow-card rounded-card`            | cards                                         |
| `text-slate-*`                 | `text-ink`, `text-ink-2`, `text-ink-3`                       | primary, secondary, meta                      |
| amber accent / primary buttons | `bg-sea text-white`                                          | primary actions, Review Queue pill, logo pill |
| amber hook / Tier 1            | `bg-sun` (Tier 1 only), `bg-sun-tint` (hooks, MEDIUM, stale) | priority and Jack's hook                      |
| `slate-900` secondary button   | `bg-cream text-ink`                                          | secondary buttons                             |
| emerald                        | `leaf`                                                       | talked, enriched, HIGH                        |
| rose                           | `clay`                                                       | needs disambiguation, errors                  |
| purple                         | `plum` (dashed outline only)                                 | inferred                                      |

Rules: Tier 1 is the only solid `sun` fill in the app. Status colours never carry meaning alone; each badge also has a word, and status badges have a dot. The `*-ink` text colours pass 4.5:1 on their own tint.

## Type

| Role                  | Classes                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Page title (H1)       | `font-display font-bold text-[52px] leading-[56px] tracking-[-0.8px]`, ends with a period ("People in your orbit.") |
| Person H1 (headline)  | `font-display font-bold text-[40px] leading-[46px] tracking-[-0.5px]`                                               |
| Section H2            | `font-display font-bold text-2xl` (24/29) or `text-[26px]` for tier group headings                                  |
| Card headline         | `font-display font-bold text-[19px] leading-[25px]`                                                                 |
| Eyebrow               | `font-mono text-xs font-medium uppercase tracking-[1.5px] text-ink-3`                                               |
| Body                  | `font-sans text-[15px] leading-6` (notes), `text-sm` in dense UI                                                    |
| Meta / dates / counts | `font-mono text-xs text-ink-3`                                                                                      |

## Global shell (`components/AppShell.tsx`)

- Sticky white header with a bottom border in `line`. Content max width 1150px with 24px gutters.
- Left: a `CRM` mono pill in `sea`, then the "Who Does What" wordmark (Bricolage 800, 21px).
- Nav pills: People, Summit 2026, Ask CRM, Stale & Disambiguate. The active pill is `bg-ink text-white`. Min height 40px.
- Right: Review Queue pill (`sea`, with the count in a `sun` chip), Agent and Content text links, and an initials avatar.
- The whole row is `flex-wrap`. On phones, swap the nav for a bottom tab bar (People, Summit, Ask, Cleanup) with 48px targets. See `reference/Mobile.dc.html`.

## Screens

### `/people` (reference/Main.dc.html)

- Header row: eyebrow "Recall by what they do", H1 "People in your orbit." On the right, a quick-add form card: Name and Hint fields (44px) and a **+ Add & Snoop** button.
- After an add: an `AgentBanner` with tone `info`: "**Snooping on {name}.** Findings land in Review. Nothing is saved until you approve it." plus "Review →".
- Search: a 64px pill input with a search icon and the topic-style placeholder from the brief.
- Body: `flex flex-wrap gap-8`. Filter sidebar `flex-[1_1_220px] max-w-[260px]`; results `flex-[999_1_560px] min-w-0`. The sidebar stacks above the results on phones.
- Filter groups are `fieldset`s with a mono-caps legend; each row is a checkbox, label and count. Groups: Priority tier, Organisation, Tags, Interests · inferred, Enrichment status. "Clear all filters" is an outline pill.
- Results bar: "{n} people" (display 18px), active filter chips (`bg-ink` with a × button), and a Sort select.
- Grid: `grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4` of `PersonCard`.
- Pagination: Previous, "Page x of y" (mono), Next.

### `/people/:id` (reference/Person.dc.html)

- An action row: "← All people" on the left; on the right **Enrich (Deep Snoop)** (primary, with a "$1.00 budget" sub-pill), **Refresh diff** (secondary, "$0.25"), **Edit in CMS** (outline).
- `AgentBanner` with the agent's reply and "Review staged diff →". Include the spend when known ("Spent $0.62 of $1.00").
- Hero card: a 160px avatar; then badges (tier, status, `TalkedIndicator` outlined variant); the headline as H1; "**Name** · Role @ Org · Location"; public link pills (show a dashed "No Bluesky found" pill when a profile is missing); an Interests row of `InterestChip`s or "None inferred from public sources yet."
- Two columns: `flex-[999_1_560px]` left and `flex-[1_1_340px]` right.
  - Left: the **Deep-Snoop notes** card. The eyebrow gives the approval date and a `ConfidenceBadge` sits on the right. Render the fixed Markdown sections as H3 + paragraph. "Conversation starters" goes in a `bg-sand` rounded block as an ordered list.
  - Left: **Field provenance** table: Field, Confidence, Source (mono, `sea` link or `ink-3` "no source …"), Fetched. Wrap it in `overflow-x-auto`. Add a footnote about the X handle.
  - Right: **Talks & Jack's hook**: the talk title in quotes, the event link, and a `HookCallout`.
  - Right: **Interactions**: the eyebrow "Have I talked with {first name}?". The quick-log form on `bg-paper` uses kind radio pills (the selected pill is `bg-ink`), a summary field, an optional follow-up and a **Log interaction** button (`bg-ink`). The timeline below shows newest first: kind pill, mono date, summary, and "Follow-up:" line.
- Missing person: the `EmptyState` "Not in the CRM: {id}" with a link back.

### `/events/:id` (reference/Event.dc.html)

- Eyebrow "Conference target map", H1 event name, "dates · location · Event site ↗".
- Progress on the right: "{talked} of {total} talked" and a `leaf` progress bar (`role="progressbar"`), plus mono "{n} days out".
- Import panel: one card with an explainer line and an **Import speaker-map Markdown** toggle (`aria-expanded`). Open, it shows a mono textarea on `bg-paper`, a **Stage import to /review** primary button, and a status pill ("2 rows parsed: 0 new people, 2 updates staged.").
- Tier groups: a 2px `ink` rule under each heading row (tier badge, title, mono count). Empty group: "Nobody in this tier yet."
- `SpeakerRow`: avatar, headline (link), meta, talk in quotes, and an inline hook strip (a `sun-tint` "HOOK" label and text). Without a hook, show a `sand` strip reading "No hook yet. Add one from the card." On the right: a `TalkedIndicator` pill and "Open card →".

### `/ask` (reference/Ask.dc.html)

- Narrow column: `max-w-[860px]`.
- Eyebrow "Read-only Q&A" plus a `leaf` "✓ Read-only toolset verified" pill. H1 "Ask the CRM." and the lede "Answers come only from people already in the CRM. If someone isn't here, it says so."
- Suggested questions are outline pill buttons.
- "You asked" turns: right-aligned bubble on `bg-cream`, `text-ink-2`, with a mono-caps label.
- "CRM answer" turns: a card with the eyebrow "CRM answer · {n} people cited". **Cited mini cards come first** (`grid auto-fill minmax(240px)`), then the Markdown answer, then a top-bordered footer with "Save as briefing →".
- Not found: a `NotInCrmCallout` (`sun-tint` block) with **Snoop the web for this** (primary) and **Add a note** (outline). Add a note expands an inline form: textarea, Cancel (ghost) and Save (`bg-ink`).
- The input bar is sticky at the bottom: a pill input with an Ask button. While a request runs, the button reads "Checking CRM…" and a status line appears with a pulsing `sea` dot.

### `/stale` (reference/Stale.dc.html)

- Eyebrow "CRM hygiene", H1 "Stale & disambiguate.", and the lede about never merging people who share a name.
- **Needs disambiguation**: a heading with a `clay` count chip. The cards use a `clay-line` border, status and tier badges, the headline, "**Name** · context", candidates in a `<pre>` on `bg-paper`, and a **Resolve candidates →** button (`bg-clay-ink text-white`).
- **Stale cards**: rows with a stale badge, mono "Last enriched: date", headline, name, **Refresh (diff-only) $0.25** (secondary) and "Card →".
- Empty states: "No people waiting on disambiguation." / "All enriched cards are fresh."

## Accessibility (required, not polish)

- Real `<button>`, `<a href>`, `<label>` + `<input>`. Use no click handlers on divs.
- Touch targets are at least 44px on anything used at a conference (form controls, primary buttons, nav on mobile).
- Focus: a 2px `sea-mid` outline with 1px offset (`focus-visible:outline-2 outline-offset-1 outline-sea-mid`).
- Decorative avatars are `aria-hidden` because the name is always in text nearby. Status banners use `role="status"`, and load errors use `role="alert"`.
- Pulsing dots respect `prefers-reduced-motion` (use `motion-safe:animate-pulse`).

## Done when

- [ ] Every route listed above matches its reference artboard at 1280px and still works at 390px wide with no horizontal scroll.
- [ ] No `stone-`, `slate-`, `emerald-`, `rose-`, `amber-` or `purple-` Tailwind classes remain in `examples/crm`.
- [ ] Tier, status, confidence, inferred, talked, hook, banner and avatar render only through `components/ui.tsx`. There is no one-off restyling.
- [ ] The Review Queue count is live, and every agent banner links to Review.
- [ ] Inferred data is never shown without the dashed `plum` treatment.
- [ ] With AI unconfigured, the app renders the neutral banner and the agent buttons are disabled with an explanation.
- [ ] Loading skeletons, empty states and an error with a "Try again" button exist on every screen.
