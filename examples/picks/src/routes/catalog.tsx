import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { AuthHeaderSlot } from '@tanstack/cms-ui-react'
import { createSearchClient } from '@tanstack/search-client'
import { createSearchStore } from '@tanstack/search-headless'
import {
  ActiveFilters,
  FacetList,
  Pagination,
  RangeFacet,
  ResultCount,
  Results,
  SearchInput,
  useSearchState,
} from '@tanstack/search-ui-react'
import {
  getSearchFeatures,
  searchPicks,
  translatePicks,
} from '../search.functions'
import '../styles.css'
export const Route = createFileRoute('/')({
  loader: () => getSearchFeatures(),
  component: Catalog,
})
function Catalog() {
  const features = Route.useLoaderData()
  const [search] = useState(() => {
    const client = createSearchClient({
      transport: (request) => searchPicks({ data: request }),
    })
    return createSearchStore({
      query: client.search,
      facets: ['vendor', 'material', 'thickness_mm', 'width_mm'],
      initial: { limit: 6 },
    })
  })
  const state = useSearchState(search)
  const [aiError, setAiError] = useState(''),
    [translating, setTranslating] = useState(false)
  useEffect(() => {
    void search.refresh()
    return () => search.cancel()
  }, [search])
  async function translate() {
    setTranslating(true)
    setAiError('')
    try {
      search.setFilter(await translatePicks({ data: state.text }))
      search.setText('')
    } catch (error) {
      setAiError(error instanceof Error ? error.message : String(error))
    } finally {
      setTranslating(false)
    }
  }
  return (
    <main>
      <header>
        <div>
          <p className="eyebrow">THE PICK LIBRARY</p>
          <h1>Find your next pick.</h1>
          <p>
            Classics and small-batch favorites. Explore by feel, material, and
            maker.
          </p>
        </div>
        <AuthHeaderSlot />
      </header>
      <section className="search-bar">
        <SearchInput
          search={search}
          label="What are you looking for?"
          placeholder="Try warm, strumming, or Jazz III…"
        />
        {features.translate && (
          <button
            disabled={translating || !state.text.trim()}
            onClick={() => void translate()}
          >
            {translating ? 'Translating…' : 'Interpret with AI'}
          </button>
        )}
      </section>
      {aiError && <p role="alert">{aiError}</p>}
      <div className="catalog">
        <aside>
          <FacetList search={search} field="vendor" label="Maker" />
          <FacetList
            search={search}
            field="material"
            label="Material"
            hierarchy
          />
          <RangeFacet
            search={search}
            field="thickness_mm"
            label="Thickness (mm)"
          />
          <RangeFacet search={search} field="width_mm" label="Width (mm)" />
          <button onClick={() => search.clearFacets()}>Clear facets</button>
        </aside>
        <section>
          <div className="results-toolbar">
            <ResultCount search={search} />
            <label>
              Sort
              <select
                aria-label="Sort"
                value={
                  typeof state.sort === 'object'
                    ? `${state.sort.field}:${state.sort.dir}`
                    : 'relevance'
                }
                onChange={(event) => {
                  const value = event.target.value
                  if (value === 'relevance') search.setSort('relevance')
                  else {
                    const [field, dir] = value.split(':')
                    search.setSort({
                      field,
                      dir: dir === 'desc' ? 'desc' : 'asc',
                    })
                  }
                }}
              >
                <option value="relevance">Relevance</option>
                <option value="thickness_mm:asc">Thickness: thin first</option>
                <option value="thickness_mm:desc">
                  Thickness: thick first
                </option>
                <option value="name:asc">Name</option>
              </select>
            </label>
          </div>
          <ActiveFilters search={search} />
          <Results
            search={search}
            className="pick-results"
            getKey={(hit) => hit.id}
          >
            {({ doc }) => (
              <article>
                <div
                  className="pick-art"
                  style={{
                    background: String(doc.material).startsWith('wood')
                      ? '#9c7350'
                      : ({
                          yellow: '#ddad38',
                          green: '#5c9070',
                          blue: '#56799b',
                          red: '#b8524c',
                          amber: '#cf9950',
                          brown: '#9c7350',
                          swirl: '#9a79aa',
                        }[String(doc.color)] ?? '#b7a995'),
                  }}
                  aria-hidden="true"
                >
                  <span>{String(doc.thickness_mm)}</span>
                </div>
                <p className="maker">{String(doc.vendor)}</p>
                <h2>{String(doc.name)}</h2>
                <p className="spec">
                  {String(doc.thickness_mm)} mm ·{' '}
                  {String(doc.material).split('/').at(-1)}
                </p>
                <p>{String(doc.notes)}</p>
                <a
                  href={String(doc.source_url)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Manufacturer details ↗
                </a>
              </article>
            )}
          </Results>
          <Pagination search={search} />
        </section>
      </div>
      <footer>
        Public catalog specifications. Notes are demo search tags; scan geometry
        has not been measured.
      </footer>
    </main>
  )
}
