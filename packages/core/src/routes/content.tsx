import { Link, createFileRoute } from '@tanstack/react-router'
import { collections } from '../schema'
import { listDocs } from '../server/api'
import { MediaImg } from '../lib/media-img'
import { AdminShell } from '../components/admin-shell'

export const Route = createFileRoute('/content')({
  loader: () => listDocs(),
  component: Content,
})

function Content() {
  const store = Route.useLoaderData()
  return (
    <AdminShell>
      <div className="space-y-8">
        {Object.values(collections()).map((collection) => {
          const docs = store[collection.name] ?? {}
          const hasImage = collection.fields.some((f) => f.type === 'image')
          return (
            <section key={collection.name}>
              <h2 className="mb-3 text-lg font-semibold">{collection.label}</h2>
              <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
                {Object.entries(docs).map(([id, doc]) => (
                  <li key={id}>
                    <Link
                      to="/edit/$collection/$id"
                      params={{ collection: collection.name, id }}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50"
                    >
                      {hasImage &&
                        (typeof doc.hero === 'string' && doc.hero ? (
                          <MediaImg
                            src={doc.hero}
                            className="h-10 w-16 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <span className="h-10 w-16 shrink-0 rounded bg-neutral-100" />
                        ))}
                      <span className="flex-1 font-medium">
                        {String(doc[collection.titleField] ?? id)}
                      </span>
                      <span className="text-xs text-neutral-400">
                        {doc.published ? 'published' : 'draft'}
                      </span>
                    </Link>
                  </li>
                ))}
                {Object.keys(docs).length === 0 && (
                  <li className="px-4 py-3 text-sm text-neutral-400">
                    No documents yet.
                  </li>
                )}
              </ul>
            </section>
          )
        })}
      </div>
    </AdminShell>
  )
}
