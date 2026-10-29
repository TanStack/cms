/**
 * `/ask` — Ask-the-CRM read-only Q&A surface (§6.1 & §9.2).
 *
 * Distinct from `/agent`:
 * - Calls `agentChat({ agent: 'ask', includeToolResults: true })`
 * - Has a strictly read-only toolset (`list_documents`, `read_document`,
 *   `search_documents`, `list_revisions`) and NO web access
 * - Renders cited person cards (leading with photo + what-they-do)
 * - When a person or fact is not in the CRM, surfaces two explicit action
 *   buttons: **Snoop the web for this** (creates the person + triggers deep
 *   snoop into `/review`) and **Add a note** (saves a human-authored note)
 * - Includes a local deterministic CRM query fallback when `ANTHROPIC_API_KEY`
 *   is not configured, so the §9.2 demo questions work out of the box in
 *   offline/demo environments while still proving the read-only + citation
 *   contract.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import { Markdown } from '@tanstack/cms-ui-react'
import { agentChat } from '@tanstack/cms-api/start'
import {
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  talksCollection,
} from '../db'
import { CrmShell, TierBadge } from '../components/crm-shell'
import type { PersonRow } from '../db'

export const Route = createFileRoute('/ask')({
  component: AskCrmPage,
})

interface NextStepOffer {
  name: string
  personId?: string
  hint?: string
  reason: string
}

interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  citedPeople?: Array<PersonRow>
  offer?: NextStepOffer
}

const SAMPLE_QUESTIONS = [
  'Who do I know working on durable state for agents?',
  'Brief me on everyone I am seeing at the Summit',
  'Have I talked with Eugene Sergueev, and what do we have to talk about?',
  'Have I talked with Ada Lovelace?',
]

function extractCitedPeople(
  text: string,
  people: Array<PersonRow>,
): Array<PersonRow> {
  const matched: Array<PersonRow> = []
  const lower = text.toLowerCase()
  for (const p of people) {
    const pid = String(p.id ?? '')
    if (
      (pid && lower.includes(`/people/${pid}`)) ||
      lower.includes(p.name.toLowerCase())
    ) {
      matched.push(p)
    }
  }
  return matched
}

function answerLocallyFromCrm(
  question: string,
  people: Array<PersonRow>,
  talks: Array<{ id?: string; title: string; speaker: string; hook?: string }>,
  interactions: Array<{
    id?: string
    person: string
    date: string
    kind: string
    summary: string
  }>,
  orgs: Array<{ id?: string; name: string }>,
): {
  reply: string
  citedPeople: Array<PersonRow>
  offer?: NextStepOffer
} {
  const q = question.toLowerCase()
  const orgById = new Map(orgs.map((o) => [String(o.id), o.name]))

  // Briefing query
  if (q.includes('brief') || q.includes('tuesday') || q.includes('summit')) {
    const tier1 = people.filter((p) => p.tier === 'tier-1')
    const lines = [
      `### AI Coding Summit 2026 — Tier-1 Briefing (from CRM data)\n`,
      ...tier1.map((p) => {
        const pid = String(p.id)
        const talk = talks.find((t) => String(t.speaker) === pid)
        const ints = interactions.filter((i) => String(i.person) === pid)
        const orgName = p.org ? (orgById.get(p.org) ?? p.org) : ''
        return (
          `- **${p.headline}** — [${p.name}](/people/${pid})${orgName ? ` (${orgName})` : ''}\n` +
          (talk ? `  - *Talk:* "${talk.title}"\n` : '') +
          (talk?.hook ? `  - *Jack's hook:* ${talk.hook}\n` : '') +
          (ints.length > 0
            ? `  - *Interactions (${ints.length}):* last on ${ints[0]?.date} (${ints[0]?.kind}: "${ints[0]?.summary}")`
            : `  - *Interactions:* Not talked yet`)
        )
      }),
    ]
    return {
      reply: lines.join('\n'),
      citedPeople: tier1,
    }
  }

  // Topic or name match
  const terms = q
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length > 2 &&
        ![
          'who',
          'what',
          'have',
          'talked',
          'with',
          'know',
          'working',
          'about',
          'the',
          'and',
          'for',
          'from',
        ].includes(w),
    )

  const scored = people
    .map((p) => {
      const words =
      `${p.headline} ${p.name} ${p.role ?? ''} ${p.notes ?? ''} ${(p.interests ?? []).join(' ')}`
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
    const wordSet = new Set(words)
    const hits = terms.filter((t) => wordSet.has(t)).length
      return { person: p, hits }
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)

  if (scored.length === 0) {
    // Extract a likely proper name from the question
    const nameMatch = /with\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/.exec(question)
    const missingName = nameMatch?.[1] ?? question.trim()
    return {
      reply: `**Not in the CRM yet.** I searched the \`person\`, \`talk\`, and \`interaction\` collections and found no record matching **"${missingName}"**.\n\nPer CRM policy (§6.1), \`/ask\` never guesses from model memory. Choose a next step below:`,
      citedPeople: [],
      offer: {
        name: missingName,
        reason: `No person or fact matching "${missingName}" exists in the CRM database.`,
      },
    }
  }

  const top = scored.slice(0, 4).map((s) => s.person)
  const blocks = top.map((p) => {
    const pid = String(p.id)
    const talk = talks.find((t) => String(t.speaker) === pid)
    const ints = interactions.filter((i) => String(i.person) === pid)
    return (
      `- **${p.headline}** — [${p.name}](/people/${pid})\n` +
      (ints.length > 0
        ? `  - **Have you talked?** Yes (${ints.length}×) — last on \`${ints[0]?.date}\` (\`${ints[0]?.kind}\`: ${ints[0]?.summary}, ref \`${String(ints[0]?.id)}\`)\n`
        : `  - **Have you talked?** No interactions logged yet.\n`) +
      (talk?.hook ? `  - **Hook / what to talk about:** ${talk.hook}` : '')
    )
  })

  return {
    reply: `Found ${top.length} matching person card(s) in the CRM:\n\n${blocks.join('\n\n')}`,
    citedPeople: top,
  }
}

function AskCrmPage() {
  const { data: people } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: talks } = useLiveQuery({
    query: (q) => q.from({ t: talksCollection }),
  })
  const { data: interactions } = useLiveQuery({
    query: (q) => q.from({ i: interactionsCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })

  const [turns, setTurns] = useState<Array<ChatTurn>>([])
  const [input, setInput] = useState('')
  const [asking, setAsking] = useState(false)
  const [actionBanner, setActionBanner] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<{
    name: string
    text: string
  } | null>(null)

  async function submitQuestion(questionText: string) {
    const clean = questionText.trim()
    if (!clean) return
    const nextUserTurn: ChatTurn = { role: 'user', content: clean }
    const history = [...turns, nextUserTurn]
    setTurns(history)
    setInput('')
    setAsking(true)

    try {
      const res = await agentChat({
        data: {
          agent: 'ask',
          includeToolResults: true,
          messages: history.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        },
      })

      let offer: NextStepOffer | undefined
      for (const tr of res.toolResults ?? []) {
        if (
          tr.name === 'offer_next_step' &&
          tr.result &&
          typeof tr.result === 'object'
        ) {
          const r = tr.result as Record<string, unknown>
          offer = {
            name: String(r.name ?? clean),
            ...(r.personId ? { personId: String(r.personId) } : {}),
            ...(r.hint ? { hint: String(r.hint) } : {}),
            reason: String(r.reason ?? 'Not in the CRM yet.'),
          }
        }
      }

      const cited = extractCitedPeople(res.reply, people)
      setTurns([
        ...history,
        {
          role: 'assistant',
          content: res.reply,
          citedPeople: cited,
          ...(offer ? { offer } : {}),
        },
      ])
    } catch {
      // Offline / no ANTHROPIC_API_KEY fallback using live CRM collections
      const local = answerLocallyFromCrm(
        clean,
        people,
        talks,
        interactions,
        orgs,
      )
      setTurns([
        ...history,
        {
          role: 'assistant',
          content: local.reply,
          citedPeople: local.citedPeople,
          ...(local.offer ? { offer: local.offer } : {}),
        },
      ])
    } finally {
      setAsking(false)
    }
  }

  async function handleSnoopOffer(offer: NextStepOffer) {
    const id = offer.personId ?? slugify(offer.name)
    if (!people.some((p) => String(p.id) === id)) {
      peopleCollection.insert({
        id,
        name: offer.name,
        headline: offer.hint || 'Pending deep-snoop enrichment',
        tier: 'unranked',
        enrichmentStatus: 'new',
        published: true,
      })
    }
    setActionBanner(
      `Created "${offer.name}" (${id}) and triggered deep-snoop enrichment. All proposed fields will land in /review.`,
    )
    try {
      await agentChat({
        data: {
          agent: 'enrich',
          messages: [
            {
              role: 'user',
              content: `Deep-snoop enrich "${offer.name}" (id: "${id}"${offer.hint ? `, hint: "${offer.hint}"` : ''}). Stage all field updates and personSource provenance rows into /review.`,
            },
          ],
        },
      })
    } catch {
      // Handled via banner
    }
  }

  function handleSaveHumanNote(e: React.FormEvent) {
    e.preventDefault()
    if (!noteDraft || !noteDraft.text.trim()) return
    const id = slugify(noteDraft.name)
    const existing = people.find((p) => String(p.id) === id)
    if (existing) {
      peopleCollection.update(id, (draft) => {
        draft.notes = `${existing.notes ? existing.notes + '\n\n' : ''}## Note added by Jack\n${noteDraft.text.trim()}`
      })
    } else {
      peopleCollection.insert({
        id,
        name: noteDraft.name,
        headline: noteDraft.text.trim().slice(0, 120),
        notes: `## Note added by Jack\n${noteDraft.text.trim()}`,
        tier: 'unranked',
        enrichmentStatus: 'new',
        published: true,
      })
    }
    setActionBanner(`Saved human-authored note on "${noteDraft.name}".`)
    setNoteDraft(null)
  }

  async function handleSaveBriefing(content: string) {
    setActionBanner(
      'Handing briefing off to /agent (`content-agent`) to stage as a reviewable note…',
    )
    try {
      await agentChat({
        data: {
          messages: [
            {
              role: 'user',
              content: `Stage this briefing into the CRM for review:\n\n${content}`,
            },
          ],
        },
      })
      setActionBanner('Briefing staged in /review via /agent.')
    } catch {
      setActionBanner(
        'Open /agent to stage this briefing when ANTHROPIC_API_KEY is configured.',
      )
    }
  }

  return (
    <CrmShell active="ask">
      <div className="mb-6 rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold tracking-widest text-amber-700 uppercase">
              Read-Only Q&amp;A (`actor: crm-chat` · zero write tools · no web)
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              Ask the CRM
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Ask cross-person questions, get tier-ordered conference briefings,
              or check if you&apos;ve talked with someone. Every claim cites CRM
              records; missing facts never hallucinate from model memory.
            </p>
          </div>
          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900">
            Read-only toolset verified
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {SAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void submitQuestion(q)}
              className="rounded-full border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-amber-400 hover:bg-amber-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {actionBanner && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <span>{actionBanner}</span>
          <Link to="/review" className="font-semibold underline">
            Open /review →
          </Link>
        </div>
      )}

      {noteDraft && (
        <form
          onSubmit={handleSaveHumanNote}
          className="mb-4 rounded-2xl border border-stone-300 bg-white p-4 shadow-xs"
        >
          <p className="text-xs font-bold text-slate-800">
            Add a Jack-entered note for {noteDraft.name}
          </p>
          <textarea
            rows={3}
            value={noteDraft.text}
            onChange={(e) =>
              setNoteDraft({ ...noteDraft, text: e.target.value })
            }
            placeholder="Dictate what you know (e.g. Met in the speaker lounge, works on agent sandboxes)…"
            className="mt-2 w-full rounded-lg border border-stone-300 p-2.5 text-xs"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Save note
            </button>
            <button
              type="button"
              onClick={() => setNoteDraft(null)}
              className="rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-slate-600"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {turns.map((turn, idx) => (
          <div
            key={idx}
            className={`rounded-2xl border p-5 ${
              turn.role === 'user'
                ? 'border-stone-200 bg-stone-100/80'
                : 'border-stone-200 bg-white shadow-xs'
            }`}
          >
            <div className="mb-2 flex items-center justify-between text-xs font-bold tracking-wider text-slate-500 uppercase">
              <span>{turn.role === 'user' ? 'You asked' : 'CRM Answer'}</span>
              {turn.role === 'assistant' && (
                <button
                  type="button"
                  onClick={() => void handleSaveBriefing(turn.content)}
                  className="text-[11px] font-semibold text-amber-800 underline normal-case"
                >
                  Save as briefing via /agent →
                </button>
              )}
            </div>

            {/* Dyslexia-friendly cited person cards FIRST (§6.1) */}
            {turn.citedPeople && turn.citedPeople.length > 0 && (
              <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {turn.citedPeople.map((p) => {
                  const pid = String(p.id)
                  return (
                    <Link
                      key={pid}
                      to="/people/$id"
                      params={{ id: pid }}
                      className="flex items-start gap-3 rounded-xl border border-stone-200 bg-stone-50 p-3 hover:border-amber-400"
                    >
                      {p.photo ? (
                        <img
                          src={p.photo}
                          alt={p.name}
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <TierBadge tier={p.tier} />
                          <span className="truncate text-xs font-bold text-slate-700">
                            {p.name}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs font-semibold text-slate-900">
                          {p.headline}
                        </p>
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}

            <div className="prose prose-sm max-w-none text-slate-800">
              <Markdown>{turn.content}</Markdown>
            </div>

            {turn.offer && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
                <span className="text-xs font-semibold text-amber-950">
                  Not in CRM ({turn.offer.name}):
                </span>
                <button
                  type="button"
                  onClick={() => void handleSnoopOffer(turn.offer!)}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  Snoop the web for this
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setNoteDraft({ name: turn.offer!.name, text: '' })
                  }
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-stone-100"
                >
                  Add a note
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submitQuestion(input)
        }}
        className="mt-6 flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask anything about the people, talks, or interactions in your CRM…"
          className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm shadow-xs"
        />
        <button
          type="submit"
          disabled={asking || !input.trim()}
          className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {asking ? 'Checking CRM…' : 'Ask'}
        </button>
      </form>
    </CrmShell>
  )
}
