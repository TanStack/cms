/**
 * VoteButtons — the worked reference for §6 of the voting skill.
 *
 * Up arrow / score / down arrow with optimistic updates. Reads initial state
 * from the loader (or `fetchVoteState`), reconciles with the `castVote`
 * response, and degrades to a sign-in prompt when unauthenticated.
 */
import { useState } from 'react'
import { castVote, fetchVoteState } from './votes'
import type { VoteState, VoteValue } from './votes'

export function VoteButtons({
  postId,
  initial,
  isAuthenticated,
}: {
  postId: string
  initial: VoteState
  isAuthenticated: boolean
}) {
  const [state, setState] = useState<VoteState>(initial)
  const [pending, setPending] = useState(false)

  async function vote(value: VoteValue) {
    if (!isAuthenticated || pending) return
    const prev = state
    // Optimistic update: apply toggle semantics locally first.
    const retracting = prev.myVote === value
    const next: VoteState = retracting
      ? {
          upvotes: prev.upvotes - (value === 1 ? 1 : 0),
          downvotes: prev.downvotes - (value === -1 ? 1 : 0),
          score: prev.score - value,
          myVote: 0,
        }
      : {
          upvotes:
            prev.upvotes + (value === 1 ? 1 : 0) - (prev.myVote === 1 ? 1 : 0),
          downvotes:
            prev.downvotes +
            (value === -1 ? 1 : 0) -
            (prev.myVote === -1 ? 1 : 0),
          score: prev.score + value - prev.myVote,
          myVote: value,
        }
    setState(next)
    setPending(true)
    try {
      const tally = await castVote({ data: { postId, value } })
      setState({ ...tally, myVote: retracting ? 0 : value })
    } catch {
      setState(prev) // reconcile: roll back on failure
    } finally {
      setPending(false)
    }
  }

  async function refresh() {
    try {
      setState(await fetchVoteState({ data: { postId } }))
    } catch {
      // keep the last known state
    }
  }

  if (!isAuthenticated) {
    return (
      <div className="flex items-center gap-2 text-sm text-gray-500">
        <span>▲ {state.score} ▼</span>
        <span>Sign in to vote</span>
      </div>
    )
  }

  const btn = (value: VoteValue, label: string) => (
    <button
      type="button"
      disabled={pending}
      onClick={() => vote(value)}
      aria-pressed={state.myVote === value}
      className={`px-2 py-1 rounded ${
        state.myVote === value
          ? 'bg-orange-500 text-white'
          : 'bg-gray-100 hover:bg-gray-200'
      } disabled:opacity-50`}
    >
      {label}
    </button>
  )

  return (
    <div className="flex items-center gap-2" onMouseLeave={refresh}>
      {btn(1, '▲')}
      <span className="min-w-8 text-center font-medium">{state.score}</span>
      {btn(-1, '▼')}
    </div>
  )
}
