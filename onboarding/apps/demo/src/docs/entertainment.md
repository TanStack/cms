## Entertainment setup

A streaming-tracker onboarding backed by TMDB. It exercises every library feature at once: the **canned account section** merges with a taste-setup flow (namespaces `account` and `taste`, so `validate({ namespace: 'taste' })` scopes to one section), app-owned **session persistence** (via the machine's `onSave` / `initialSnapshot` hooks) restores mid-flow reloads **without the password** (password fields default to `persist: false`), and the collected answers become an actionable watchlist on the completion screen.

<!-- @source flows/entertainment.ts -->

The `viewing-habits` answer drives **conditional steps**: `when: ({ values }) => values.mediums !== 'tv'` hides the favorite-movies step for TV-only viewers, and vice versa. The services field uses a custom TanStack Form field component (`component: 'ChecklistField'`) registered through the wizard's `fieldComponents` map.

<!-- @source controls/checklist-field.tsx -->

### Data-backed controls: TanStack Query + Pacer

Both pickers are instance-scoped controls whose data comes from server functions through TanStack Query — the TMDB key never reaches the browser. The genre picker renders the merged movie+TV genre list (prefetched in the route loader via `queryClient.ensureQueryData`; keyless it falls back to a static list). The title picker debounces the search input with TanStack Pacer's `useDebouncedValue` and renders a poster grid; one component serves the movie and TV steps — the step's `path` picks the medium.

<!-- @source controls/genre-picker.ts -->

<!-- @source controls/genre-picker-ui.tsx -->

<!-- @source controls/title-picker-ui.tsx -->

<!-- @source tmdb-queries.ts -->

### Tools shared by UI and AI

The same `set_genres` / `set_favorite_movies` / `set_favorite_shows` tools drive the pickers **and** the taste chat. The favorites tools take plain titles, resolve each via TMDB search, write `{ id, title, year }[]`, and reject titles that don't resolve — the system prompt tells the model to call the read-only `search_titles` tool first and never invent TMDB ids. Tool arguments are validated against their Zod schemas before execution, and the built-in `set_field` tool only writes paths the flow declares.

<!-- @source tmdb.functions.ts -->

### Mounting + the watchlist

The wizard follows the same controlled-machine pattern as the other variants (`useOnboarding` + `?step=` URL sync), passing the controls, tools, and the chat renderer per instance. `renderComplete` fetches `getTmdbRecommendations` for the picked favorites and filters the result by the chosen genres — "Your first watchlist" proves the onboarding data is immediately useful.

<!-- @source entertainment-wizard.tsx -->
