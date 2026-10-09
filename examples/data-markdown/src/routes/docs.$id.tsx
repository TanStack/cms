import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { eq } from '@tanstack/db'
import { docsCollection } from '../collections'

export const Route = createFileRoute('/docs/$id')({
  component: PostView,
})

function PostView() {
  const { id } = Route.useParams()
  const { data: post } = useLiveQuery({
    query: (q) =>
      q
        .from({ docs: docsCollection })
        .where(({ docs }) => eq(docs.id, id))
        .findOne(),
  })

  if (!post) return <p className="text-neutral-500">Not found.</p>

  return (
    <article>
      <Link to="/" className="text-sm text-neutral-500 hover:underline">
        ← All posts
      </Link>
      <h2 className="mt-2 text-3xl font-bold">{String(post.title)}</h2>
      <p className="mt-1 text-sm text-neutral-500">
        {String(post.date)} · {(post.tags as Array<string>).join(', ')}
      </p>
      <div className="prose mt-6 whitespace-pre-wrap">{String(post.body)}</div>
    </article>
  )
}
