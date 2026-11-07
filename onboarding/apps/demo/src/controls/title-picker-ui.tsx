import { useState } from 'react'
import { useDebouncedValue } from '@tanstack/react-pacer'
import { useQuery } from '@tanstack/react-query'
import type { ControlRenderProps } from '@tanstack/react-onboarding'
import { posterUrl, tmdbTitleSearchQuery } from '../tmdb-queries'
import { MAX_FAVORITES, favoritesValue } from './title-picker'
import type { FavoriteTitle } from './title-picker'

/**
 * UI for `tmdb.titlePicker`. The text input is debounced with TanStack Pacer
 * (`useDebouncedValue`), the search runs through TanStack Query against the
 * `searchTmdbTitles` server function, and results render as a poster grid.
 * Keyless, search returns `unavailable: true` and the picker falls back to
 * free-text favorites.
 */
export function TitlePicker({
  value,
  onChange,
  machine,
  disabled,
}: ControlRenderProps<Array<FavoriteTitle>>) {
  // One component serves both favorites steps; the current step's `path`
  // decides which medium to search.
  const step = machine.currentStep
  const medium =
    step?.type === 'control' && step.path === 'favoriteShows' ? 'tv' : 'movie'
  const noun = medium === 'tv' ? 'show' : 'movie'

  const [query, setQuery] = useState('')
  const [debouncedQuery] = useDebouncedValue(query, { wait: 300 })
  const trimmed = debouncedQuery.trim()
  const search = useQuery({
    ...tmdbTitleSearchQuery(trimmed, medium),
    enabled: trimmed.length > 0,
  })

  const picked = favoritesValue(value)
  const full = picked.length >= MAX_FAVORITES

  function add(favorite: FavoriteTitle) {
    if (full) return
    if (picked.some((p) => p.title === favorite.title && p.id === favorite.id))
      return
    onChange([...picked, favorite])
  }

  function remove(favorite: FavoriteTitle) {
    onChange(
      picked.filter(
        (p) => !(p.id === favorite.id && p.title === favorite.title),
      ),
    )
  }

  const unavailable = search.data?.unavailable === true
  const results =
    search.data && !search.data.unavailable ? search.data.titles : []

  return (
    <div className="title-picker">
      {picked.length ? (
        <div
          className="chip-picker"
          role="group"
          aria-label={`Picked ${noun}s`}
        >
          {picked.map((favorite) => (
            <button
              key={`${favorite.id ?? 'text'}-${favorite.title}`}
              type="button"
              className="chip on"
              disabled={disabled}
              onClick={() => remove(favorite)}
            >
              {favorite.title}
              {favorite.year !== null ? ` (${favorite.year})` : ''} ✕
            </button>
          ))}
        </div>
      ) : null}

      <label className="onboarding-field">
        <span>
          Search for a {noun} ({picked.length}/{MAX_FAVORITES})
        </span>
        <input
          type="search"
          value={query}
          placeholder={medium === 'tv' ? 'e.g. Severance' : 'e.g. Arrival'}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {search.isFetching ? <p role="status">Searching…</p> : null}

      {unavailable && trimmed ? (
        <div className="tmdb-note" role="status">
          <p>No TMDB key configured — add favorites as free text instead.</p>
          <button
            type="button"
            disabled={disabled || full}
            onClick={() => add({ id: null, title: trimmed, year: null })}
          >
            Add “{trimmed}”
          </button>
        </div>
      ) : null}

      {results.length ? (
        <ul className="poster-grid" aria-label={`Matching ${noun}s`}>
          {results.map((title) => {
            const poster = posterUrl(title.posterPath)
            return (
              <li key={`${title.medium}:${title.id}`}>
                <button
                  type="button"
                  className="poster-card"
                  disabled={disabled || full}
                  onClick={() =>
                    add({ id: title.id, title: title.title, year: title.year })
                  }
                >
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
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
