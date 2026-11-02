import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { eq } from '@tanstack/db'
import { docsCollection } from '../collections'

export const Route = createFileRoute('/')({
  component: PostList,
})

function PostList() {
  const { data: posts, isLoading } = useLiveQuery({
    query: (q) =>
      q
        .from({ docs: docsCollection })
        .where(({ docs }) => eq(docs.published, true))
        .orderBy(({ docs }) => docs.date, 'desc'),
  })

  if (isLoading) return <p className="text-neutral-500">Loading…</p>

  return (
    <ul className="space-y-6">
      {posts.map((p) => (
        <li key={p.id} className="border-b pb-6">
          <Link
            to="/docs/$id"
            params={{ id: p.id }}
            className="text-xl font-semibold hover:underline"
          >
            {String(p.title)}
          </Link>
          <p className="mt-1 text-sm text-neutral-500">
            {String(p.date)} · {(p.tags as Array<string>).join(', ')}
          </p>
        </li>
      ))}
    </ul>
  )
}
