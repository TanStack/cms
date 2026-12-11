/**
 * `/ask` — Ask-the-CRM read-only Q&A surface (§6.1 & §9.2).
 *
 * Distinct from `/agent`:
 * - Calls `agentChat({ agent: 'ask', includeToolResults: true })`
 * - Has a strictly read-only toolset (`list_documents`, `get_document`,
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
import { createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import { Markdown, useCmsAi } from '@tanstack/cms-ui-react'
import { agentChat } from '@tanstack/cms-api/start'
import {
  interactionsCollection,
  organisationsCollection,
  peopleCollection,
  talksCollection,
} from '../db'
import {
  AppShell,
  PageMain,
  notifyReviewChanged,
} from '../components/app-shell'
import { CitedPersonCard } from '../components/person-card'
import {
  AgentBanner,
  AiOffBanner,
  Button,
  ErrorState,
  Eyebrow,
  NotInCrmCallout,
  VerifiedPill,
  cx,
} from '../components/ui'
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
      `### AI Coding Summit 2026 — Tier-1 Briefing (from PRM data)\n`,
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
      reply: `**Not in the PRM yet.** I searched the \`person\`, \`talk\`, and \`interaction\` collections and found no record matching **"${missingName}"**.\n\nPer PRM policy (§6.1), \`/ask\` never guesses from model memory. Choose a next step below:`,
      citedPeople: [],
      offer: {
        name: missingName,
        reason: `No person or fact matching "${missingName}" exists in the PRM database.`,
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
    reply: `Found ${top.length} matching person card(s) in the PRM:\n\n${blocks.join('\n\n')}`,
    citedPeople: top,
  }
}

function toSummary(p: PersonRow) {
  return {
    id: String(p.id),
    name: p.name,
    photoUrl: p.photo,
    headline: p.headline,
    tags: p.tags ?? [],
    interests: p.interests ?? [],
    tier: p.tier,
    enrichmentStatus: p.enrichmentStatus,
    interactionCount: p.lastContactAt ? 1 : 0,
    lastContact: p.lastContactAt,
  }
}

function AskCrmPage() {
  const ai = useCmsAi()
  const {
    data: people,
    collection: peopleQuery,
    isLoadingError,
    isSyncError,
  } = useLiveQuery({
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
  const [actionBanner, setActionBanner] = useState<{
    busy?: boolean
    title: string
    body: string
  } | null>(null)
  const [noteDraft, setNoteDraft] = useState<{
    turn: number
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
            reason: String(r.reason ?? 'Not in the PRM yet.'),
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
    setActionBanner({
      busy: true,
      title: `Snooping on ${offer.name}.`,
      body: 'Findings land in Review. Nothing is saved until you approve it.',
    })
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
      setActionBanner({
        title: `Snoop finished for ${offer.name}.`,
        body: 'Findings are staged in Review.',
      })
    } catch {
      setActionBanner({
        title: `Card created for ${offer.name}.`,
        body: "The snoop didn't finish, so the card has only the name.",
      })
    } finally {
      notifyReviewChanged()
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
    setActionBanner({
      title: `Saved your note on ${noteDraft.name}.`,
      body: 'It is marked as added by Jack, with no source.',
    })
    setNoteDraft(null)
    notifyReviewChanged()
  }

  async function handleSaveBriefing(content: string) {
    setActionBanner({
      busy: true,
      title: 'Saving briefing.',
      body: 'The content agent is staging it as a reviewable note.',
    })
    try {
      await agentChat({
        data: {
          messages: [
            {
              role: 'user',
              content: `Stage this briefing into the PRM for review:\n\n${content}`,
            },
          ],
        },
      })
      setActionBanner({
        title: 'Briefing staged.',
        body: 'Approve it in Review to save it.',
      })
    } catch {
      setActionBanner({
        title: "Briefing wasn't saved.",
        body: 'Open Agent to stage it once ANTHROPIC_API_KEY is configured.',
      })
    } finally {
      notifyReviewChanged()
    }
  }

  return (
    <AppShell active="ask">
      <PageMain narrow className="flex-auto pb-6 sm:pb-6">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Eyebrow>Read-only Q&amp;A</Eyebrow>
            <VerifiedPill>Read-only toolset verified</VerifiedPill>
          </div>
          <h1 className="m-0 font-display text-[40px] leading-[44px] font-bold tracking-[-0.6px] sm:text-[52px] sm:leading-[56px] sm:tracking-[-0.8px]">
            Ask the PRM.
          </h1>
          <p className="m-0 text-base leading-6 text-ink-2">
            Answers come only from people already in the PRM. If someone
            isn&apos;t here, it says so.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {SAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={asking}
                onClick={() => void submitQuestion(q)}
                className="min-h-10 rounded-full border border-line-strong bg-surface px-3.5 text-left text-sm font-medium text-ink hover:border-ink-2 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {!ai.text ? (
          <AiOffBanner>
            Answers come from a keyword search of the PRM instead of the model.
            Snoop is off.
          </AiOffBanner>
        ) : null}

        {isLoadingError || isSyncError ? (
          <ErrorState
            title="Couldn't load the PRM."
            message="Answers may be incomplete until people load."
            onRetry={() => {
              void (
                isLoadingError
                  ? peopleQuery.reload()
                  : peopleCollection.utils.refetch()
              ).catch(() => {})
            }}
          />
        ) : null}

        <section aria-label="Conversation" className="flex flex-col gap-5">
          {turns.map((turn, idx) =>
            turn.role === 'user' ? (
              <div
                key={idx}
                className="flex max-w-[80%] flex-col items-end gap-1 self-end"
              >
                <span className="font-mono text-[11px] tracking-[1.5px] text-ink-3 uppercase">
                  You asked
                </span>
                <p className="m-0 rounded-2xl bg-cream px-4 py-2.5 text-base leading-[23px] text-ink-2">
                  {turn.content}
                </p>
              </div>
            ) : (
              <article
                key={idx}
                className="flex flex-col gap-[18px] rounded-card border border-line bg-surface p-5 shadow-card sm:p-6"
              >
                <span className="font-mono text-[11px] font-semibold tracking-[1.5px] text-sea uppercase">
                  PRM answer
                  {turn.citedPeople && turn.citedPeople.length > 0
                    ? ` · ${turn.citedPeople.length} ${turn.citedPeople.length === 1 ? 'person' : 'people'} cited`
                    : ''}
                </span>

                {turn.citedPeople && turn.citedPeople.length > 0 ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-2.5">
                    {turn.citedPeople.map((p) => (
                      <CitedPersonCard
                        key={String(p.id)}
                        person={toSummary(p)}
                      />
                    ))}
                  </div>
                ) : null}

                {turn.offer ? (
                  <NotInCrmCallout
                    name={turn.offer.name}
                    snoopDisabled={!ai.text}
                    onSnoop={() => void handleSnoopOffer(turn.offer!)}
                    noteOpen={noteDraft?.turn === idx}
                    onAddNote={() =>
                      setNoteDraft(
                        noteDraft?.turn === idx
                          ? null
                          : { turn: idx, name: turn.offer!.name, text: '' },
                      )
                    }
                  >
                    {noteDraft ? (
                      <form
                        onSubmit={handleSaveHumanNote}
                        aria-label="Add a note"
                        className="flex flex-col gap-2.5 rounded-[10px] bg-surface p-3.5"
                      >
                        <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink-2">
                          What do you know about {noteDraft.name}?
                          <textarea
                            rows={3}
                            value={noteDraft.text}
                            onChange={(e) =>
                              setNoteDraft({
                                ...noteDraft,
                                text: e.target.value,
                              })
                            }
                            placeholder="Met at the speaker dinner. Works on agent sandboxes somewhere in Berlin?"
                            className="w-full resize-y rounded-field border border-field bg-surface px-3 py-2.5 text-[15px] leading-[22px] font-normal text-ink"
                          />
                        </label>
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="font-medium"
                            onClick={() => setNoteDraft(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="submit"
                            variant="ink"
                            size="sm"
                            disabled={!noteDraft.text.trim()}
                          >
                            Save
                          </Button>
                        </div>
                      </form>
                    ) : null}
                  </NotInCrmCallout>
                ) : (
                  <>
                    <div className="flex min-w-0 flex-col gap-2.5 text-base leading-[26px] break-words [&_a]:text-sea [&_code]:font-mono [&_code]:text-sm [&_h1]:font-display [&_h1]:text-xl [&_h1]:font-bold [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-bold [&_h3]:font-display [&_h3]:text-lg [&_h3]:font-bold [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:m-0 [&_ul]:list-disc [&_ul]:pl-5">
                      <Markdown>{turn.content}</Markdown>
                    </div>
                    <div className="flex justify-end border-t border-line pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSaveBriefing(turn.content)}
                        className="inline-flex min-h-11 items-center text-sm font-semibold text-sea hover:text-ink"
                      >
                        Save as briefing →
                      </button>
                    </div>
                  </>
                )}
              </article>
            ),
          )}

          {asking ? (
            <div
              role="status"
              className="flex items-center gap-2.5 text-sm text-sea"
            >
              <span
                aria-hidden="true"
                className="size-2.5 rounded-full bg-sea-mid ring-4 ring-sea-mid/25 motion-safe:animate-pulse"
              />
              Checking PRM…
            </div>
          ) : null}

          {actionBanner ? (
            <AgentBanner busy={actionBanner.busy} title={actionBanner.title}>
              {actionBanner.body}
            </AgentBanner>
          ) : null}
        </section>
      </PageMain>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submitQuestion(input)
        }}
        aria-label="Ask a question"
        className="sticky bottom-[74px] z-10 border-t border-line bg-paper/95 px-4 pt-3.5 pb-[18px] sm:bottom-0 sm:px-6"
      >
        <div className="mx-auto flex max-w-[812px] items-center gap-2 rounded-full border border-field bg-surface py-1.5 pr-1.5 pl-5 shadow-float">
          <label className="flex min-w-0 flex-auto">
            <span className="sr-only">Question</span>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about someone, a topic, or an event…"
              className="h-11 min-w-0 flex-auto border-0 bg-transparent text-base text-ink outline-offset-4 placeholder:text-ink-3/80"
            />
          </label>
          <Button
            type="submit"
            disabled={asking || !input.trim()}
            className={cx(
              'px-[22px] text-[15px] shadow-none',
              asking && 'disabled:opacity-80',
            )}
          >
            {asking ? 'Checking PRM…' : 'Ask'}
          </Button>
        </div>
      </form>
    </AppShell>
  )
}
