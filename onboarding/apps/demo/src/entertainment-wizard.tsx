import { OnboardingWizard, useOnboarding } from '@tanstack/react-onboarding'
import { OnboardingChatStep } from '@tanstack/react-onboarding/chat'
import { useQuery } from '@tanstack/react-query'
import type {
  OnboardingMachine,
  PersistSnapshot,
} from '@tanstack/onboarding-core'
import { ChecklistField } from './controls/checklist-field'
import { genrePickerControl } from './controls/genre-picker'
import { GenrePicker } from './controls/genre-picker-ui'
import { favoritesValue, titlePickerControl } from './controls/title-picker'
import { TitlePicker } from './controls/title-picker-ui'
import {
  entertainmentDemo,
  searchTitlesTool,
  setFavoriteMoviesTool,
  setFavoriteShowsTool,
} from './flows/entertainment'
import { onboardingProvider } from './onboarding-provider'
import { useWizardRouterSync } from './router-sync'
import {
  posterUrl,
  tmdbGenresQuery,
  tmdbRecommendationsQuery,
} from './tmdb-queries'
import type { TmdbFavoriteRef } from './tmdb.server'

const AUTH = {
  email: 'jack@example.com',
  givenName: 'Jack',
  familyName: 'Herrington',
}

// Account fields pre-filled from the signed-in user — the app owns initial
// values now that flow-level `seed` is gone (F2.5).
const authInitialValues = {
  email: AUTH.email,
  firstName: AUTH.givenName,
  lastName: AUTH.familyName,
}

// Session persistence is app-owned now (F7.6): the app reads the snapshot at
// construction and writes it on every (coalesced) onSave. Core stores nothing.
const SNAPSHOT_KEY = 'onboarding:demo-entertainment'

function loadEntertainmentSnapshot(): PersistSnapshot | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(SNAPSHOT_KEY)
    return raw ? (JSON.parse(raw) as PersistSnapshot) : null
  } catch {
    return null
  }
}

function saveEntertainmentSnapshot(snapshot: PersistSnapshot) {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot))
  } catch {
    /* quota / private mode — best effort */
  }
}

export function EntertainmentWizard({
  onStatus,
}: {
  onStatus: (status: string) => void
}) {
  const machine = useOnboarding(entertainmentDemo, {
    context: { auth: AUTH },
    initialValues: authInitialValues,
    initialSnapshot: loadEntertainmentSnapshot(),
    onSave: saveEntertainmentSnapshot,
    controls: [genrePickerControl, titlePickerControl],
    tools: [searchTitlesTool, setFavoriteMoviesTool, setFavoriteShowsTool],
    submits: {
      'demo.createAccount': async (values) => {
        onStatus(`Created account for ${String(values.email)}`)
      },
    },
    onComplete: async () => {
      onStatus('Taste profile saved — building your first watchlist.')
    },
  })
  useWizardRouterSync(machine)

  return (
    <OnboardingWizard
      machine={machine}
      controls={{
        'tmdb.genrePicker': GenrePicker,
        'tmdb.titlePicker': TitlePicker,
      }}
      fieldComponents={{ ChecklistField }}
      conversation={(step, m) => (
        <OnboardingChatStep
          step={step}
          machine={m}
          provider={onboardingProvider}
        />
      )}
      renderComplete={(m) => <Watchlist machine={m} />}
    />
  )
}

const WATCHLIST_LIMIT = 10

/**
 * Completion screen: the collected favorites feed `getTmdbRecommendations`
 * (via TanStack Query) and the chosen genres filter the result — the
 * onboarding answers are actionable immediately.
 */
function Watchlist({ machine }: { machine: OnboardingMachine }) {
  const values = machine.state.values
  const favorites = [
    ...favoritesValue(values.favoriteMovies).map((f) => ({
      ...f,
      medium: 'movie' as const,
    })),
    ...favoritesValue(values.favoriteShows).map((f) => ({
      ...f,
      medium: 'tv' as const,
    })),
  ]
  // Free-text favorites (keyless fallback) have no TMDB id to recommend from.
  const refs: Array<TmdbFavoriteRef> = favorites.flatMap((f) =>
    f.id === null ? [] : [{ id: f.id, medium: f.medium }],
  )
  const genreNames = Array.isArray(values.genres)
    ? (values.genres as Array<string>)
    : []

  const genres = useQuery(tmdbGenresQuery)
  const recommendations = useQuery({
    ...tmdbRecommendationsQuery(refs),
    enabled: refs.length > 0,
  })

  const chosen = new Set(genreNames.map((name) => name.toLowerCase()))
  const chosenIds = new Set(
    (genres.data?.genres ?? [])
      .filter((genre) => chosen.has(genre.name.toLowerCase()))
      .map((genre) => genre.id),
  )
  const all =
    recommendations.data && !recommendations.data.unavailable
      ? recommendations.data.titles
      : []
  const matching = all.filter((title) =>
    title.genreIds.some((id) => chosenIds.has(id)),
  )
  // The genre filter only actually applies when it matched something; otherwise
  // we show the unfiltered recommendations and the copy must not claim a filter.
  const filterApplied = matching.length > 0
  const watchlist = (filterApplied ? matching : all).slice(0, WATCHLIST_LIMIT)

  const basis = favorites.map((f) => f.title).join(', ') || 'your answers'
  const summary =
    genreNames.length === 0
      ? 'Based on your favorites.'
      : filterApplied
        ? `Based on ${basis} — filtered by ${genreNames.join(', ')}.`
        : `Based on ${basis} — no recommendations matched ${genreNames.join(', ')}, showing all.`

  return (
    <div className="done watchlist">
      <h2>Your first watchlist</h2>
      <p>{summary}</p>

      {refs.length === 0 ? (
        <p role="status">
          No TMDB-resolved favorites to recommend from — add a TMDB key and pick
          favorites from the search results to get a live watchlist.
        </p>
      ) : recommendations.isPending ? (
        <p role="status">Building your watchlist…</p>
      ) : recommendations.isError ? (
        <p role="alert">Could not load recommendations.</p>
      ) : recommendations.data.unavailable ? (
        <p role="status">
          No TMDB key configured — recommendations are unavailable, but your
          taste profile below is saved.
        </p>
      ) : watchlist.length === 0 ? (
        <p role="status">TMDB had no recommendations for those favorites.</p>
      ) : (
        <ul className="poster-row" aria-label="Recommended titles">
          {watchlist.map((title) => {
            const poster = posterUrl(title.posterPath)
            return (
              <li key={`${title.medium}:${title.id}`} className="poster-card">
                {poster ? (
                  <img src={poster} alt="" loading="lazy" />
                ) : (
                  <span className="poster-fallback" aria-hidden="true">
                    🎬
                  </span>
                )}
                <span className="poster-title">
                  {title.title}
                  {title.year !== null ? ` (${title.year})` : ''}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <pre>{JSON.stringify(values, null, 2)}</pre>
      <button type="button" onClick={() => machine.reset()}>
        Reset flow
      </button>
    </div>
  )
}
