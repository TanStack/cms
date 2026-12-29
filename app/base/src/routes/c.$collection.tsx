import { useEffect, useState } from 'react'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { lte } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { getCmsConfig } from '@tanstack/cms-core'
import { BaseLayout } from '../ui'
import { liveCollection } from '../live'

export const Route = createFileRoute('/c/$collection')({
  validateSearch: (search: Record<string, unknown>) => ({
    view: search.view === 'low-stock' ? 'low-stock' : '',
  }),
  beforeLoad: ({ params }) => {
    if (!Object.hasOwn(getCmsConfig().collections, params.collection))
      throw notFound()
  },
  component: CollectionPage,
})
function CollectionPage() {
  const { collection } = Route.useParams()
  const { view } = Route.useSearch()
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <BaseLayout>
      <h1>{getCmsConfig().collections[collection].label}</h1>
      <p>
        Records update as your shop changes.{' '}
        <a href={`/content?collection=${encodeURIComponent(collection)}`}>
          Manage in Content
        </a>
      </p>
      {ready ? (
        <Rows
          key={`${collection}:${view}`}
          name={collection}
          lowStock={view === 'low-stock'}
        />
      ) : (
        <p>Loading records…</p>
      )}
    </BaseLayout>
  )
}
function Rows({ name, lowStock }: { name: string; lowStock: boolean }) {
  const { data, collection, isLoading, isLoadingError, isSyncError } =
    useLiveQuery((q) => {
      const query = q.from({ row: liveCollection(name) })
      return name === 'inventory' && lowStock
        ? query.where(({ row }) =>
            lte(row.quantity as number, row.reorderThreshold as number),
          )
        : query
    })
  const fields = getCmsConfig().collections[name].fields.filter(
    (f) => f.name !== 'published',
  )
  if (isLoadingError || isSyncError)
    return (
      <div role="alert">
        <p>
          Unable to load records. Check your access or try signing in again.
        </p>
        <button
          type="button"
          onClick={() => {
            void (
              isLoadingError
                ? collection.reload()
                : liveCollection(name).utils.refetch()
            ).catch(() => {})
          }}
        >
          Retry
        </button>
      </div>
    )
  if (isLoading) return <p>Loading records…</p>
  return (
    <div className="card scroll">
      <table>
        <thead>
          <tr>
            {fields.map((f) => (
              <th key={f.name}>{f.label}</th>
            ))}
            <th>Record</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.id}>
              {fields.map((f) => (
                <td key={f.name}>
                  {typeof row[f.name] === 'object'
                    ? JSON.stringify(row[f.name])
                    : String(row[f.name] ?? '—')}
                </td>
              ))}
              <td>
                <a href={`/edit/${name}/${encodeURIComponent(row.id)}`}>Open</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data.length && <p>No records yet.</p>}
    </div>
  )
}
