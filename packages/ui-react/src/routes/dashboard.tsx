import { Link, createFileRoute } from '@tanstack/react-router'
import {
  adminPath,
  canAccessCollection,
  collections,
  hasPermission,
} from '@tanstack/cms-core'
import { listDocumentSummaries, reviewSnapshot } from '@tanstack/cms-api/start'
import { AdminShell } from '../primitives'
import { adminT } from '../lib/i18n'
import type { AdminMessageId } from '../lib/i18n'
import { routeSession, useCmsAuth } from '../lib/auth'
import '../app-renderers'

/** One collection's counts for the "At a glance" cards. */
interface GlanceStat {
  collection: string
  label: string
  total: number
  published: number
}

/** A row in the recent-activity feed (a slice of the review audit trail). */
interface ActivityItem {
  id: string
  decision: string
  type: string
  collection: string
  docId: string
  actor: string
  at: string
}

const TYPE_LABELS: Record<string, AdminMessageId> = {
  create: 'review.type.create',
  update: 'review.type.update',
  delete: 'review.type.delete',
}

const DECISION_LABELS: Record<string, AdminMessageId> = {
  approved: 'review.decision.approved',
  rejected: 'review.decision.rejected',
  discarded: 'review.decision.discarded',
  refused: 'review.decision.refused',
  transitioned: 'review.decision.transitioned',
  staged: 'review.decision.staged',
}

export const Route = createFileRoute('/dashboard')({
  loader: async ({ context }) => {
    const session = routeSession(context)
    if (!hasPermission(session, 'content.read')) {
      return {
        stats: [] as Array<GlanceStat>,
        pending: 0,
        activity: [] as Array<ActivityItem>,
      }
    }

    const cols = Object.values(collections()).filter(
      (c) => !c.system && canAccessCollection(session, c, 'read'),
    )

    // One pair of count-only reads per collection: `total` is returned
    // regardless of `limit`, so a page of 1 is enough to read the counts.
    const stats = await Promise.all(
      cols.map(async (c): Promise<GlanceStat> => {
        const [all, published] = await Promise.all([
          listDocumentSummaries({
            data: { collection: c.name, status: 'all', limit: 1 },
          }),
          listDocumentSummaries({
            data: { collection: c.name, status: 'published', limit: 1 },
          }),
        ])
        return {
          collection: c.name,
          label: c.label,
          total: all.total,
          published: published.total,
        }
      }),
    )

    // `reviewSnapshot` needs only `content.read`, so it works for any author;
    // its audit trail doubles as the recent-activity feed.
    const snapshot = await reviewSnapshot()
    const activity: Array<ActivityItem> = snapshot.audit
      .slice(0, 8)
      .map((a) => ({
        id: a.id,
        decision: a.decision ?? 'staged',
        type: (a.type as string | undefined) ?? 'update',
        collection: a.collection,
        docId: a.docId,
        actor: a.actor,
        at: a.at,
      }))

    return { stats, pending: snapshot.pending.length, activity }
  },
  component: DashboardPage,
})

function DashboardPage() {
  const { stats, pending, activity } = Route.useLoaderData()
  const session = useCmsAuth()
  const name = session.user?.name

  return (
    <AdminShell>
      <div className="space-y-8">
        <header>
          <h1 className="text-xl font-bold tracking-tight text-[var(--cms-admin-fg-strong)]">
            {name
              ? adminT('dashboard.greeting', { name })
              : adminT('dashboard.greetingAnon')}
          </h1>
          <p className="mt-1 text-sm text-[var(--cms-admin-muted)]">
            {adminT('dashboard.subtitle')}
          </p>
        </header>

        <section aria-labelledby="dashboard-glance" className="space-y-3">
          <h2
            id="dashboard-glance"
            className="text-sm font-semibold text-[var(--cms-admin-fg)]"
          >
            {adminT('dashboard.atAGlance')}
          </h2>
          {stats.length === 0 ? (
            <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-8 text-center text-sm text-[var(--cms-admin-muted)]">
              {adminT('dashboard.noCollections')}
            </p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stats.map((s) => (
                <li key={s.collection}>
                  <Link
                    to={adminPath('/content')}
                    search={{ collection: s.collection }}
                    className="block rounded-lg border border-neutral-200 bg-white p-4 transition hover:border-indigo-300 hover:shadow-2xs"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-neutral-900">
                        {s.label}
                      </span>
                      <span className="text-2xl font-bold tabular-nums text-neutral-900">
                        {s.total}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500">
                      {adminT('dashboard.stat', {
                        published: s.published,
                        total: s.total,
                      })}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-[var(--cms-admin-fg)]">
              {adminT('dashboard.reviewQueue')}
            </h2>
            <p className="mt-2 text-sm text-neutral-600">
              {pending > 0
                ? adminT('dashboard.pendingCount', { count: pending })
                : adminT('dashboard.pendingNone')}
            </p>
            <Link
              to={adminPath('/review')}
              className="mt-3 inline-block rounded-md bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100"
            >
              {adminT('dashboard.openReview')}
            </Link>
          </div>

          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-[var(--cms-admin-fg)]">
              {adminT('dashboard.recentActivity')}
            </h2>
            {activity.length === 0 ? (
              <p className="mt-2 text-sm text-neutral-500">
                {adminT('dashboard.noActivity')}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-neutral-100 text-xs">
                {activity.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="font-medium text-neutral-600">
                        {adminT(
                          DECISION_LABELS[a.decision] ?? TYPE_LABELS.update,
                        )}
                      </span>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-neutral-600">
                        {adminT(TYPE_LABELS[a.type] ?? TYPE_LABELS.update)}
                      </span>
                      <span className="text-neutral-700">
                        {a.collection}/{a.docId}
                      </span>
                    </span>
                    <span className="shrink-0 text-neutral-400">
                      {a.actor} · {new Date(a.at).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </AdminShell>
  )
}
