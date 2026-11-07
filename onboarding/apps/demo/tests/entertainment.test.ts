import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import type { PersistSnapshot } from '@tanstack/onboarding-core'
import {
  createScriptedOnboardingProvider,
  executeAppTool,
  executeSystemTool,
  runOnboardingTurn,
} from '@tanstack/onboarding-ai'
import {
  createSearchTitlesTool,
  createSetFavoritesTool,
  entertainmentDemo,
} from '../src/flows/entertainment'
import type { SearchTitlesFn } from '../src/flows/entertainment'
import { genrePickerControl } from '../src/controls/genre-picker'
import { titlePickerControl } from '../src/controls/title-picker'
import type { TmdbTitle } from '../src/tmdb.server'

// The taste-chat step references these app tools; construction (F2.1) requires
// them registered even for machines that never open the chat.
const tasteChatTools = [
  createSearchTitlesTool(),
  createSetFavoritesTool({
    name: 'set_favorite_movies',
    medium: 'movie',
    path: 'favoriteMovies',
  }),
  createSetFavoritesTool({
    name: 'set_favorite_shows',
    medium: 'tv',
    path: 'favoriteShows',
  }),
]

const CATALOG: Array<TmdbTitle> = [
  {
    id: 603,
    medium: 'movie',
    title: 'The Matrix',
    year: 1999,
    posterPath: '/matrix.jpg',
    overview: 'A hacker learns the truth.',
    genreIds: [878, 28],
  },
  {
    id: 624860,
    medium: 'movie',
    title: 'The Matrix Resurrections',
    year: 2021,
    posterPath: null,
    overview: 'Back into the Matrix.',
    genreIds: [878, 28],
  },
  {
    id: 27205,
    medium: 'movie',
    title: 'Inception',
    year: 2010,
    posterPath: '/inception.jpg',
    overview: 'Dreams within dreams.',
    genreIds: [878, 53],
  },
  {
    id: 95396,
    medium: 'tv',
    title: 'Severance',
    year: 2022,
    posterPath: '/severance.jpg',
    overview: 'Work-life separation, literally.',
    genreIds: [18, 878],
  },
]

/** Deterministic stand-in for the searchTmdbTitles server function. */
function createMockSearch() {
  return vi.fn<SearchTitlesFn>(async ({ query, medium }) => {
    const wanted = query.trim().toLowerCase()
    return {
      unavailable: false,
      titles: CATALOG.filter(
        (t) =>
          (medium === 'both' || t.medium === medium) &&
          t.title.toLowerCase().includes(wanted),
      ),
    }
  })
}

const ACCOUNT_VALUES = {
  firstName: 'Jack',
  lastName: 'Herrington',
  email: 'jack@example.com',
  password: 'correct-horse',
  timezone: 'America/Los_Angeles',
}

const HABIT_VALUES = {
  mediums: 'both',
  services: ['netflix', 'max'],
  bingeStyle: 'binge',
}

const GENRES = ['Science Fiction', 'Drama', 'Thriller']

function createEntertainmentMachine(
  options: {
    search?: SearchTitlesFn
    initialValues?: Record<string, unknown>
    onComplete?: (values: Record<string, unknown>) => void | Promise<void>
  } = {},
) {
  const search = options.search ?? createMockSearch()
  return createOnboardingMachine(entertainmentDemo, {
    
    controls: [genrePickerControl, titlePickerControl],
    tools: [
      createSearchTitlesTool(search),
      createSetFavoritesTool({
        name: 'set_favorite_movies',
        medium: 'movie',
        path: 'favoriteMovies',
        search,
      }),
      createSetFavoritesTool({
        name: 'set_favorite_shows',
        medium: 'tv',
        path: 'favoriteShows',
        search,
      }),
    ],
    submits: { 'demo.createAccount': async () => {} },
    onComplete: options.onComplete,
    initialValues: options.initialValues,
  })
}

function createFakeSessionStorage() {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

/** App-owned session persistence, mirroring entertainment-wizard.tsx (F7.6). */
const SNAPSHOT_KEY = 'onboarding:demo-entertainment'
/** Flush coalesced onSave (microtask-batched, F7.5). */
const flushMicrotasks = () => Promise.resolve()

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('entertainment flow', () => {
  it('gates the favorites steps off mediums, including mid-flow toggles (C1)', () => {
    const machine = createEntertainmentMachine({
      initialValues: { ...ACCOUNT_VALUES, ...HABIT_VALUES, genres: GENRES },
    })
    // mediums 'both': profile, viewing-habits, genres, favorite-movies,
    // favorite-shows, taste-chat.
    expect(machine.getFlowState().totalSteps).toBe(6)

    machine.goTo('favorite-shows')
    expect(machine.currentStep?.id).toBe('favorite-shows')
    expect(machine.stepIndex).toBe(4)

    // Hide an EARLIER step while mid-flow: the current step must not retarget
    // (stepId stays the source of truth; the index is re-derived).
    machine.setValue('mediums', 'tv')
    expect(machine.getFlowState().totalSteps).toBe(5)
    expect(machine.currentStep?.id).toBe('favorite-shows')
    expect(machine.stepIndex).toBe(3)

    machine.setValue('mediums', 'both')
    expect(machine.getFlowState().totalSteps).toBe(6)
    expect(machine.currentStep?.id).toBe('favorite-shows')
    expect(machine.stepIndex).toBe(4)

    machine.setValue('mediums', 'movies')
    expect(machine.getFlowState().values.mediums).toBe('movies')
    expect(machine.getFlowState().totalSteps).toBe(5)
  })

  it('validates the taste namespace independently of account', async () => {
    const machine = createEntertainmentMachine({
      initialValues: {
        ...HABIT_VALUES,
        genres: GENRES,
        favoriteShows: [{ id: 95396, title: 'Severance', year: 2022 }],
      },
    })
    // Account fields are still blank, but the taste namespace is complete.
    expect((await machine.validate({ namespace: 'taste' })).ok).toBe(true)

    const account = await machine.validate({ namespace: 'account' })
    expect(account.ok).toBe(false)
    expect(account.issues.length).toBeGreaterThan(0)
    expect(account.issues.every((i) => i.namespace === 'account')).toBe(true)

    expect((await machine.validate()).ok).toBe(false)
  })

  it('enforces the genres min-3 rule', async () => {
    const machine = createEntertainmentMachine({
      initialValues: {
        ...ACCOUNT_VALUES,
        ...HABIT_VALUES,
        genres: ['Drama', 'Comedy'],
      },
    })
    machine.goTo('genres')
    expect(machine.canAdvance()).toBe(false)

    const short = await machine.validate({ currentStep: true })
    expect(short.ok).toBe(false)
    expect(short.issues[0]).toMatchObject({
      path: 'genres',
      message: 'Pick at least 3 genres',
      stepId: 'genres',
      namespace: 'taste',
    })

    machine.setValue('genres', GENRES)
    expect(machine.canAdvance()).toBe(true)
    expect((await machine.validate({ currentStep: true })).ok).toBe(true)
  })

  it('round-trips app-owned session persistence without the password (C2/C3)', async () => {
    const storage = createFakeSessionStorage()
    vi.stubGlobal('sessionStorage', storage)

    // Persistence is app code now (F7.6): onSave writes sessionStorage, and a
    // fresh machine restores by reading initialSnapshot back.
    const saveToSession = (snapshot: PersistSnapshot) =>
      storage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot))

    const first = createOnboardingMachine(entertainmentDemo, {
      controls: [genrePickerControl, titlePickerControl],
      tools: tasteChatTools,
      submits: { 'demo.createAccount': async () => {} },
      onSave: saveToSession,
    })
    first.setValues(ACCOUNT_VALUES)
    expect((await first.next()).ok).toBe(true)
    expect(first.currentStep?.id).toBe('viewing-habits')
    first.setValue('genres', GENRES)
    first.setChatHistory('taste-chat', [
      { role: 'user', content: 'I love slow-burn sci-fi.' },
      { role: 'assistant', content: 'Noted — picked some genres.' },
    ])
    await flushMicrotasks()

    const raw = storage.getItem(SNAPSHOT_KEY)
    expect(raw).toBeTruthy()
    // The password never reaches storage, under any key.
    expect(raw).not.toContain('correct-horse')
    const snapshot = JSON.parse(raw!) as PersistSnapshot
    expect(snapshot.stepId).toBe('viewing-habits')
    expect(snapshot.values.password).toBeUndefined()
    expect(snapshot.values.email).toBe('jack@example.com')
    expect(snapshot.history).toEqual(['profile'])
    expect(snapshot.chat?.['taste-chat']).toHaveLength(2)

    // A fresh machine (new tab / reload) restores everything but the password.
    const second = createOnboardingMachine(entertainmentDemo, {
      controls: [genrePickerControl, titlePickerControl],
      tools: tasteChatTools,
      submits: { 'demo.createAccount': async () => {} },
      initialSnapshot: JSON.parse(storage.getItem(SNAPSHOT_KEY)!),
    })
    expect(second.state.stepId).toBe('viewing-habits')
    expect(second.state.history).toEqual(['profile'])
    expect(second.state.values.email).toBe('jack@example.com')
    expect(second.state.values.firstName).toBe('Jack')
    expect(second.state.values.genres).toEqual(GENRES)
    expect(second.state.values.password).toBe('')
    expect(second.getChatHistory('taste-chat')).toHaveLength(2)
  })
})

describe('entertainment TMDB tools', () => {
  it('set_favorite_movies resolves titles via search and reports unresolved ones', async () => {
    const search = createMockSearch()
    const machine = createEntertainmentMachine({ search })

    const result = await executeAppTool(machine, {
      name: 'set_favorite_movies',
      arguments: {
        titles: ['The Matrix (1999)', 'Inception', 'Totally Made Up Movie'],
      },
    })
    expect(result.ok).toBe(true)
    const favorites = [
      { id: 603, title: 'The Matrix', year: 1999 },
      { id: 27205, title: 'Inception', year: 2010 },
    ]
    expect(result.result).toEqual({
      favorites,
      unresolved: ['Totally Made Up Movie'],
    })
    expect(machine.state.values.favoriteMovies).toEqual(favorites)
    // The "(1999)" year hint picks the original over Resurrections.
    expect(search).toHaveBeenCalledWith({
      query: 'The Matrix',
      medium: 'movie',
    })
  })

  it('fails as a ToolResult when nothing resolves, leaving values untouched', async () => {
    const machine = createEntertainmentMachine()
    const result = await executeAppTool(machine, {
      name: 'set_favorite_movies',
      arguments: { titles: ['Totally Made Up Movie'] },
    })
    expect(result.ok).toBe(false)
    expect((result.result as { error: string }).error).toContain(
      'No titles resolved',
    )
    expect(machine.state.values.favoriteMovies).toBeUndefined()
  })

  it('rejects malformed model arguments before execution (C4)', async () => {
    const search = createMockSearch()
    const machine = createEntertainmentMachine({ search })

    // String where an array of titles is required.
    const notArray = await executeAppTool(machine, {
      name: 'set_favorite_movies',
      arguments: { titles: 'The Matrix' },
    })
    expect(notArray.ok).toBe(false)
    const notArrayResult = notArray.result as {
      error: string
      issues: Array<{ path: string; message: string }>
    }
    expect(notArrayResult.error).toContain('Invalid arguments')
    expect(notArrayResult.issues[0]?.path).toBe('titles')
    expect(search).not.toHaveBeenCalled()
    expect(machine.state.values.favoriteMovies).toBeUndefined()

    // Over the five-favorite cap.
    const tooMany = await executeAppTool(machine, {
      name: 'set_favorite_movies',
      arguments: { titles: ['a', 'b', 'c', 'd', 'e', 'f'] },
    })
    expect(tooMany.ok).toBe(false)

    // Fewer than three genres (the control tool's own schema).
    const fewGenres = await executeAppTool(machine, {
      name: 'set_genres',
      arguments: { genres: ['Drama'] },
    })
    expect(fewGenres.ok).toBe(false)
    expect(machine.state.values.genres).toBeUndefined()

    // Invalid medium enum on the read-only search tool.
    const badMedium = await executeAppTool(machine, {
      name: 'search_titles',
      arguments: { query: 'severance', medium: 'book' },
    })
    expect(badMedium.ok).toBe(false)
  })

  it('constrains set_field to writable flow paths (C5)', async () => {
    const machine = createEntertainmentMachine()

    const controlPath = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'genres', value: GENRES },
    })
    expect(controlPath.ok).toBe(true)

    const favoritesPath = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: {
        path: 'favoriteShows',
        value: [{ id: 95396, title: 'Severance', year: 2022 }],
      },
    })
    expect(favoritesPath.ok).toBe(true)

    const unknown = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'watchlistName', value: 'My list' },
    })
    expect(unknown.ok).toBe(false)
    expect((unknown.result as { error: string }).error).toContain(
      'not a writable field',
    )
    // `watchlistName` is deliberately not in the flow schema — probe untyped.
    expect(
      (machine.state.values as Record<string, unknown>).watchlistName,
    ).toBeUndefined()
  })
})

describe('entertainment taste-chat conversation', () => {
  it('drives the taste-chat step end-to-end with a scripted provider', async () => {
    const search = createMockSearch()
    const completions: Array<Record<string, unknown>> = []
    const machine = createEntertainmentMachine({
      search,
      initialValues: { ...ACCOUNT_VALUES, ...HABIT_VALUES },
      onComplete: (values) => {
        completions.push(values)
      },
    })
    machine.goTo('taste-chat')

    // Same allowlist the chat UI builds: system tools + the step's tools.
    const tasteChat = entertainmentDemo.steps.find((s) => s.id === 'taste-chat')
    const toolAllowlist = [
      'get_flow_state',
      'set_field',
      'validate',
      'advance_step',
      'go_back',
      'skip_optional_step',
      'complete_flow',
      ...(tasteChat?.type === 'conversation' ? (tasteChat.tools ?? []) : []),
    ]

    const provider = createScriptedOnboardingProvider([
      {
        match: /sci-fi/i,
        reply: 'Saved your taste profile — say done when you are ready.',
        toolCalls: [
          {
            name: 'search_titles',
            arguments: { query: 'The Matrix', medium: 'movie' },
          },
          { name: 'set_genres', arguments: { genres: GENRES } },
          {
            name: 'set_favorite_movies',
            arguments: { titles: ['The Matrix (1999)', 'Inception'] },
          },
          { name: 'set_favorite_shows', arguments: { titles: ['Severance'] } },
        ],
      },
      {
        match: /done/i,
        reply: 'All set — building your watchlist.',
        toolCalls: [
          { name: 'validate', arguments: { namespace: 'taste' } },
          { name: 'advance_step', arguments: {} },
        ],
      },
    ])

    const turn1 = await runOnboardingTurn({
      machine,
      provider,
      history: machine.getChatHistory('taste-chat'),
      userMessage:
        'I love sci-fi thrillers — favorites are The Matrix, Inception, and Severance on TV',
      toolAllowlist,
    })
    machine.setChatHistory('taste-chat', turn1.messages)

    expect(turn1.toolResults.map((r) => [r.name, r.ok])).toEqual([
      ['search_titles', true],
      ['set_genres', true],
      ['set_favorite_movies', true],
      ['set_favorite_shows', true],
    ])
    expect(machine.state.values.genres).toEqual(GENRES)
    expect(machine.state.values.favoriteMovies).toEqual([
      { id: 603, title: 'The Matrix', year: 1999 },
      { id: 27205, title: 'Inception', year: 2010 },
    ])
    expect(machine.state.values.favoriteShows).toEqual([
      { id: 95396, title: 'Severance', year: 2022 },
    ])
    expect(machine.complete).toBe(false)

    const turn2 = await runOnboardingTurn({
      machine,
      provider,
      history: machine.getChatHistory('taste-chat'),
      userMessage: 'done',
      toolAllowlist,
    })
    machine.setChatHistory('taste-chat', turn2.messages)

    expect(turn2.toolResults.map((r) => [r.name, r.ok])).toEqual([
      ['validate', true],
      ['advance_step', true],
    ])
    expect(turn2.message).toBe('All set — building your watchlist.')
    expect(machine.complete).toBe(true)
    expect(completions).toHaveLength(1)
    expect(completions[0]?.genres).toEqual(GENRES)
    expect(completions[0]?.email).toBe('jack@example.com')

    // The transcript lives on machine state (persisted with the snapshot).
    const chat = machine.getChatHistory('taste-chat')
    expect(machine.state.chat['taste-chat']).toBe(chat)
    expect(chat[0]).toMatchObject({ role: 'user' })
    expect(chat[0]?.content).toContain('sci-fi')
    expect(chat.filter((m) => m.role === 'tool')).toHaveLength(6)
    expect(chat.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'All set — building your watchlist.',
    })
  })
})
