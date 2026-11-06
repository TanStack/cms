/**
 * /top — top posts by vote score. The worked reference for the voting
 * skill's extension pattern: an app-owned page added via
 * `createRoutes(definition, { custom })`, using only core primitives plus the
 * app's own `src/voting/` module. No core route was forked.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import { SiteShell } from '@tanstack/cms-ui-react/site'
import { VoteButtons } from '../voting/VoteButtons'
import { fetchTopPosts, fetchVoteState } from '../voting/votes'
import type { VoteState } from '../voting/votes'

export const Route = createFileRoute('/top')({
  loader: () => fetchTopPosts({ data: { limit: 20 } }),
  component: TopPosts,
})

function TopPosts() {
  const posts = Route.useLoaderData() as Array<{
    id: string
    title: string
    score: number
  }>
  const { isAuthenticated } = useCmsAuth()
  const [states, setStates] = useState<Record<string, VoteState>>({})

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const next: Record<string, VoteState> = {}
      for (const p of posts) {
        try {
          next[p.id] = await fetchVoteState({ data: { postId: p.id } })
        } catch {
          // leave the post without live state
        }
      }
      if (!cancelled) setStates(next)
    })()
    return () => {
      cancelled = true
    }
  }, [posts])

  return (
    <SiteShell>
      <main className="max-w-2xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold mb-6">Top posts</h1>
        {posts.length === 0 && (
          <p className="text-gray-500">
            No published posts yet — be the first to vote.
          </p>
        )}
        <ol className="space-y-4">
          {posts.map((p, i) => (
            <li key={p.id} className="flex items-start gap-4">
              <span className="text-gray-400 font-mono w-6 text-right">
                {i + 1}.
              </span>
              <div className="flex-1">
                <Link
                  to="/post/$id"
                  params={{ id: p.id }}
                  className="font-medium hover:underline"
                >
                  {p.title}
                </Link>
                <div className="mt-1">
                  <VoteButtons
                    postId={p.id}
                    initial={
                      states[p.id] ?? {
                        upvotes: 0,
                        downvotes: 0,
                        score: p.score,
                        myVote: 0,
                      }
                    }
                    isAuthenticated={isAuthenticated}
                  />
                </div>
              </div>
            </li>
          ))}
        </ol>
      </main>
    </SiteShell>
  )
}
