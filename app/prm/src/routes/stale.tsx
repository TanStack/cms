/**
 * `/stale` — the CRM's chore list (§3, §5.2, §6).
 *
 * Lists:
 * 1. People in `needs-disambiguation` (same-name stops where the agent staged
 *    a candidate note and waited for human selection).
 * 2. People whose `enrichmentStatus === 'stale'` or whose `enrichedAt` is more
 *    than 90 days ago.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { agentChat } from '@tanstack/cms-api/start'
import { useCmsAi } from '@tanstack/cms-ui-react'
import { organisationsCollection, peopleCollection } from '../db'
import {
  AppShell,
  PageHeader,
  PageMain,
  notifyReviewChanged,
} from '../components/app-shell'
import { headlineOf } from '../components/person-card'
import {
  AI_OFF_REASON,
  AgentBanner,
  AiOffBanner,
  Avatar,
  Button,
  CountChip,
  EmptyState,
  ErrorState,
  SkeletonList,
  StatusBadge,
  TierBadge,
  buttonClass,
} from '../components/ui'
import type { BannerTone } from '../components/ui'

export const Route = createFileRoute('/stale')({
  component: StalePage,
})

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000

export function isPersonStale(
  person: { enrichmentStatus?: string; enrichedAt?: string },
  nowMs = Date.now(),
): boolean {
  if (person.enrichmentStatus === 'stale') return true
  if (!person.enrichedAt) return false
  const parsed = Date.parse(person.enrichedAt)
  if (Number.isNaN(parsed)) return false
  return nowMs - parsed > NINETY_DAYS_MS
}

function StalePage() {
  const ai = useCmsAi()
  const {
    data: people,
    collection: peopleQuery,
    isLoading,
    isLoadingError,
    isSyncError,
  } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: orgs } = useLiveQuery({
    query: (q) => q.from({ o: organisationsCollection }),
  })
  const orgName = (orgId?: string) =>
    orgId ? (orgs.find((o) => String(o.id) === orgId)?.name ?? orgId) : null

  const disambiguationList = useMemo(
    () => people.filter((p) => p.enrichmentStatus === 'needs-disambiguation'),
    [people],
  )

  const staleList = useMemo(
    () =>
      people.filter(
        (p) =>
          p.enrichmentStatus !== 'needs-disambiguation' && isPersonStale(p),
      ),
    [people],
  )

  const [refreshing, setRefreshing] = useState<string | null>(null)
  const [banner, setBanner] = useState<{
    tone: BannerTone
    busy?: boolean
    title: string
    body: string
  } | null>(null)

  async function handleRefreshPerson(id: string, name: string) {
    setRefreshing(id)
    setBanner({
      tone: 'info',
      busy: true,
      title: `Refreshing ${name}.`,
      body: 'Diff-only, budget $0.25. Only changed fields are proposed.',
    })
    try {
      const res = await agentChat({
        data: {
          agent: 'enrich',
          messages: [
            {
              role: 'user',
              content: `Refresh-tier diff-only re-enrichment for "${name}" (id: "${id}"). Propose only changed fields and new personSource rows.`,
            },
          ],
        },
      })
      setBanner({ tone: 'info', title: 'Refresh finished.', body: res.reply })
    } catch (err) {
      setBanner({
        tone: 'alert',
        title: 'Refresh stopped.',
        body:
          err instanceof Error
            ? err.message
            : 'Configure ANTHROPIC_API_KEY to run enrichment.',
      })
    } finally {
      setRefreshing(null)
      notifyReviewChanged()
    }
  }

  return (
    <AppShell active="stale">
      <PageMain className="gap-9">
        <PageHeader
          eyebrow="PRM hygiene"
          title="Stale & disambiguate."
          lede="The agent never merges people who share a name. When it finds more than one match, the card waits here until you pick."
        />

        {!ai.text ? <AiOffBanner /> : null}

        {banner ? (
          <AgentBanner
            tone={banner.tone}
            busy={banner.busy}
            title={banner.title}
            linkLabel="Review staged diff →"
          >
            {banner.body}
          </AgentBanner>
        ) : null}

        {isLoadingError || isSyncError ? (
          <ErrorState
            title="Couldn't load people."
            message="The CMS didn't respond."
            onRetry={() => {
              void (
                isLoadingError
                  ? peopleQuery.reload()
                  : peopleCollection.utils.refetch()
              ).catch(() => {})
            }}
          />
        ) : null}

        <section aria-labelledby="dis-h" className="flex flex-col gap-3.5">
          <div className="flex items-baseline gap-3 border-b-2 border-ink pb-2.5">
            <h2
              id="dis-h"
              className="m-0 flex-auto font-display text-[22px] leading-7 font-bold sm:text-[26px] sm:leading-8"
            >
              Needs disambiguation
            </h2>
            <CountChip tone="clay">
              {isLoading ? '–' : disambiguationList.length}
            </CountChip>
          </div>
          {isLoading ? (
            <SkeletonList
              count={2}
              label="Loading people…"
              className="grid grid-cols-[repeat(auto-fill,minmax(min(420px,100%),1fr))] gap-4"
            />
          ) : disambiguationList.length === 0 ? (
            <EmptyState title="No people waiting on disambiguation.">
              Every name points to one person.
            </EmptyState>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(420px,100%),1fr))] gap-4">
              {disambiguationList.map((p) => {
                const pid = String(p.id)
                const context = [orgName(p.org), p.location]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <article
                    key={pid}
                    className="flex min-w-0 flex-col gap-3 rounded-card border border-clay-line bg-surface p-[22px] shadow-card"
                  >
                    <div className="flex flex-wrap gap-1.5">
                      <StatusBadge status={p.enrichmentStatus} />
                      <TierBadge tier={p.tier} />
                    </div>
                    <h3 className="m-0 font-display text-[19px] leading-[25px] font-bold">
                      {headlineOf(p)}
                    </h3>
                    <p className="m-0 text-sm text-ink-2">
                      <strong className="font-semibold text-ink">
                        {p.name}
                      </strong>
                      {context ? ` · ${context}` : ''}
                    </p>
                    {p.notes ? (
                      <pre className="m-0 overflow-x-auto rounded-field border border-line bg-paper px-3.5 py-3 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-ink-2">
                        {p.notes}
                      </pre>
                    ) : null}
                    <Link
                      to="/people/$id"
                      params={{ id: pid }}
                      className={buttonClass('danger', 'md', 'self-start')}
                    >
                      Resolve candidates →
                    </Link>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        <section aria-labelledby="stale-h" className="flex flex-col gap-3.5">
          <div className="flex items-baseline gap-3 border-b-2 border-ink pb-2.5">
            <h2
              id="stale-h"
              className="m-0 flex-auto font-display text-[22px] leading-7 font-bold sm:text-[26px] sm:leading-8"
            >
              Stale cards{' '}
              <span className="font-sans text-[15px] font-normal text-ink-3">
                enriched more than 90 days ago
              </span>
            </h2>
            <CountChip tone="sun">
              {isLoading ? '–' : staleList.length}
            </CountChip>
          </div>
          {isLoading ? (
            <SkeletonList
              count={1}
              label="Loading people…"
              className="flex flex-col gap-3"
            />
          ) : staleList.length === 0 ? (
            <EmptyState title="All enriched cards are fresh.">
              Nothing older than 90 days.
            </EmptyState>
          ) : (
            staleList.map((p) => {
              const pid = String(p.id)
              const meta = [p.name, orgName(p.org)].filter(Boolean).join(' · ')
              return (
                <article
                  key={pid}
                  className="flex flex-wrap items-center gap-x-5 gap-y-3.5 rounded-card border border-line bg-surface px-5 py-[18px]"
                >
                  <Avatar name={p.name} photoUrl={p.photo} size={48} />
                  <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status="stale" />
                      <span className="font-mono text-xs text-ink-3">
                        Last enriched: {p.enrichedAt ?? 'unknown'}
                      </span>
                    </div>
                    <h3 className="m-0 font-display text-lg leading-6 font-bold">
                      <Link
                        to="/people/$id"
                        params={{ id: pid }}
                        className="text-ink no-underline hover:underline"
                      >
                        {headlineOf(p)}
                      </Link>
                    </h3>
                    <p className="m-0 text-[13px] text-ink-3">{meta}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      meta="$0.25"
                      className="shadow-none"
                      disabled={!ai.text || refreshing !== null}
                      disabledReason={ai.text ? undefined : AI_OFF_REASON}
                      onClick={() => void handleRefreshPerson(pid, p.name)}
                    >
                      {refreshing === pid
                        ? 'Refreshing…'
                        : 'Refresh (diff-only)'}
                    </Button>
                    <Link
                      to="/people/$id"
                      params={{ id: pid }}
                      className="inline-flex min-h-11 items-center px-2 text-sm font-semibold"
                    >
                      Card →
                    </Link>
                  </div>
                </article>
              )
            })
          )}
        </section>
      </PageMain>
    </AppShell>
  )
}
