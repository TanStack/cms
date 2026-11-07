import { useQuery } from '@tanstack/react-query'
import type { ControlRenderProps } from '@tanstack/react-onboarding'
import { tmdbGenresQuery } from '../tmdb-queries'

/**
 * UI for `tmdb.genrePicker` — chips fed by the `getTmdbGenres` server function
 * through TanStack Query. Keyless, the server answers with a static genre
 * list and `unavailable: true`, so the picker still works.
 */
export function GenrePicker({
  value,
  onChange,
  disabled,
}: ControlRenderProps<Array<string>>) {
  const genres = useQuery(tmdbGenresQuery)
  const selected = Array.isArray(value) ? value : []

  function toggle(name: string) {
    if (selected.includes(name)) onChange(selected.filter((g) => g !== name))
    else onChange([...selected, name])
  }

  if (genres.isPending) return <p role="status">Loading genres…</p>
  if (genres.isError) return <p role="alert">Could not load genres.</p>

  return (
    <div className="genre-picker">
      {genres.data.unavailable ? (
        <p className="tmdb-note" role="status">
          No TMDB key configured — showing a static genre list.
        </p>
      ) : null}
      <div className="chip-picker" role="group" aria-label="Genres">
        {genres.data.genres.map((genre) => {
          const on = selected.includes(genre.name)
          return (
            <button
              key={genre.id}
              type="button"
              className={on ? 'chip on' : 'chip'}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => toggle(genre.name)}
            >
              {genre.name}
            </button>
          )
        })}
      </div>
    </div>
  )
}
