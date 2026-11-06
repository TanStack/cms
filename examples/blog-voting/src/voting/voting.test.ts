/**
 * Voting tests — the worked reference for §8 of the voting skill.
 *
 * These exercise the vote write path (toggle/flip/retract semantics,
 * one-vote-per-user, recount-from-source tallies) and the read path
 * (vote state, top-posts ordering) against the real CMS store.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import {
  closeStore,
  systemContext,
  getAs,
  listAs,
} from '@tanstack/cms-core/server'
import { castVoteForVoter, getTopPosts, getVoteState, voteId } from './votes'

describe('voting', () => {
  const tempDirs: Array<string> = []

  function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cms-voting-test-'))
    tempDirs.push(dir)
    defineCms({
      dataDir: dir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'text' },
            { name: 'upvotes', label: 'Upvotes', type: 'number' },
            { name: 'downvotes', label: 'Downvotes', type: 'number' },
            { name: 'score', label: 'Score', type: 'number' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        } as any,
        {
          name: 'vote',
          label: 'Votes',
          titleField: 'id',
          fields: [
            {
              name: 'post',
              label: 'Post',
              type: 'relation',
              collection: 'post',
            },
            { name: 'voter', label: 'Voter', type: 'text' },
            { name: 'value', label: 'Value', type: 'number' },
          ],
        } as any,
      ],
      seed: {
        documents: {
          post: {
            p1: { title: 'First', slug: '/first', published: true },
            p2: { title: 'Second', slug: '/second', published: true },
          },
        },
      },
    } as any)
    return dir
  }

  afterEach(async () => {
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('casts an upvote and caches the tally on the post', async () => {
    setup()
    const tally = await castVoteForVoter('p1', 1, 'alice')
    expect(tally).toEqual({ upvotes: 1, downvotes: 0, score: 1 })
    // The vote document exists (audit trail)…
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'vote',
            id: voteId('p1', 'alice'),
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.value,
    ).toBe(1)
    // …and the post carries the cached counts.
    const post = ((
      await getAs(systemContext('test'), {
        collection: 'post',
        id: 'p1',
        staged: false,
        populate: false,
      })
    )?.doc ?? null) as Record<string, unknown>
    expect(post.upvotes).toBe(1)
    expect(post.score).toBe(1)
  })

  it('retracts when the same vote is cast twice (toggle)', async () => {
    setup()
    await castVoteForVoter('p1', 1, 'alice')
    const tally = await castVoteForVoter('p1', 1, 'alice')
    expect(tally).toEqual({ upvotes: 0, downvotes: 0, score: 0 })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'vote',
          id: voteId('p1', 'alice'),
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('flips when the opposite vote is cast', async () => {
    setup()
    await castVoteForVoter('p1', 1, 'alice')
    const tally = await castVoteForVoter('p1', -1, 'alice')
    expect(tally).toEqual({ upvotes: 0, downvotes: 1, score: -1 })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'vote',
            id: voteId('p1', 'alice'),
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.value,
    ).toBe(-1)
  })

  it('accumulates across voters but never double-counts one voter', async () => {
    setup()
    await castVoteForVoter('p1', 1, 'alice')
    await castVoteForVoter('p1', 1, 'bob')
    await castVoteForVoter('p1', -1, 'carol')
    const tally = await castVoteForVoter('p1', 1, 'alice') // retract alice
    expect(tally).toEqual({ upvotes: 1, downvotes: 1, score: 0 })
    // Deterministic ids: exactly one doc per (post, voter), ever.
    const votes = await listAs(systemContext('test'), {
      collection: 'vote',
      populate: false,
    })
    expect(votes.total).toBe(2)
  })

  it('rejects invalid input', async () => {
    setup()
    await expect(castVoteForVoter('p1', 0 as any, 'alice')).rejects.toThrow()
    await expect(castVoteForVoter('p1', 2 as any, 'alice')).rejects.toThrow()
    await expect(castVoteForVoter('missing', 1, 'alice')).rejects.toThrow(
      /not found/,
    )
    await expect(castVoteForVoter('p1', 1, 'a:b')).rejects.toThrow(/voter/)
    await expect(castVoteForVoter('p1', 1, '')).rejects.toThrow(/voter/)
  })

  it('reports vote state including the caller\u2019s own vote', async () => {
    setup()
    await castVoteForVoter('p1', 1, 'alice')
    await castVoteForVoter('p1', -1, 'bob')
    expect(await getVoteState('p1', 'alice')).toEqual({
      upvotes: 1,
      downvotes: 1,
      score: 0,
      myVote: 1,
    })
    expect((await getVoteState('p1', 'carol')).myVote).toBe(0)
    expect((await getVoteState('p1')).myVote).toBe(0)
  })

  it('ranks top posts by score', async () => {
    setup()
    await castVoteForVoter('p2', 1, 'alice')
    await castVoteForVoter('p2', 1, 'bob')
    await castVoteForVoter('p1', 1, 'alice')
    await castVoteForVoter('p1', -1, 'carol')
    const top = await getTopPosts(10)
    expect(top.map((p) => p.id)).toEqual(['p2', 'p1'])
    expect(top[0]).toMatchObject({ score: 2, upvotes: 2, downvotes: 0 })
    expect(top[1]).toMatchObject({ score: 0, upvotes: 1, downvotes: 1 })
  })

  it('resolves posts by slug as well as id', async () => {
    setup()
    const tally = await castVoteForVoter('/first', 1, 'alice')
    expect(tally.upvotes).toBe(1)
    expect((await getVoteState('p1', 'alice')).myVote).toBe(1)
  })
})
