import { useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { editPageBlocks, listDocs, savePageBlocks } from '../server/api'
import { getTheme } from '../lib/theme'
import { useCmsAuth } from '../lib/auth'
import { BlockView } from '../components/blocks-view'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import type { DocPage } from '../components/docs-nav'
import type { NavItem } from '../components/site-shell'
import type { Block, Doc } from '../schema'

export const Route = createFileRoute('/p/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const doc = store.page?.[params.id] ?? null
    return { doc, pages: store.page ?? {} }
  },
  component: RenderedPage,
})

type Pages = Record<string, Doc>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function docPages(pages: Pages): Array<DocPage> {
  return Object.entries(pages).map(([id, d]) => ({
    id,
    title: str(d.title) || id,
    slug: str(d.slug) || `/${id}`,
    sidebarLabel: str(d.sidebarLabel),
    sidebarOrder: typeof d.sidebarOrder === 'number' ? d.sidebarOrder : 0,
    published: Boolean(d.published),
  }))
}

function pageNav(pages: Pages): Array<NavItem> {
  return docPages(pages)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({ id: p.id, label: p.sidebarLabel || p.title }))
}

function RenderedPage() {
  const { id } = Route.useParams()
  const { doc, pages } = Route.useLoaderData()
  const { variant } = getTheme()
  const { isAdmin } = useCmsAuth()
  const router = useRouter()

  const current = Array.isArray(doc?.blocks) ? (doc!.blocks as Array<Block>) : []
  const [proposed, setProposed] = useState<Array<Block> | null>(null)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<null | 'edit' | 'save'>(null)
  const [error, setError] = useState<string | null>(null)

  if (!doc) {
    return (
      <SiteShell nav={pageNav(pages)}>
        <p className="text-red-600">No page with id “{id}”.</p>
      </SiteShell>
    )
  }

  const activeProposed = isAdmin ? proposed : null
  const blocks = activeProposed ?? current
  const isChanged = (i: number) =>
    activeProposed != null &&
    JSON.stringify(activeProposed[i]) !== JSON.stringify(current[i])

  async function onEdit() {
    if (!instruction.trim()) return
    setBusy('edit')
    setError(null)
    try {
      const { blocks: next } = await editPageBlocks({
        data: { id, instruction },
      })
      setProposed(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent failed.')
    } finally {
      setBusy(null)
    }
  }

  async function onApprove() {
    if (!proposed) return
    setBusy('save')
    try {
      await savePageBlocks({ data: { id, blocks: proposed } })
      setProposed(null)
      setInstruction('')
      await router.invalidate()
    } finally {
      setBusy(null)
    }
  }

  const article = (
    <>
      <div className="mb-4 flex items-center justify-between text-xs text-[var(--cms-muted)]">
        <span>
          <code>{String(doc.slug ?? `/${id}`)}</code>
          {doc.published ? '' : ' · draft'}
        </span>
        {isAdmin && (
          <Link
            to="/edit/$collection/$id"
            params={{ collection: 'page', id }}
            className="hover:underline"
          >
            Open in admin →
          </Link>
        )}
      </div>

      {str(doc.title) && (
        <h1
          className="mb-6 text-4xl font-bold tracking-tight"
          style={{ color: 'var(--cms-heading)', fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(doc.title)}
        </h1>
      )}

      <article className="space-y-6">
        {blocks.map((block, i) => (
          <div
            key={i}
            className={
              isChanged(i)
                ? 'rounded-xl ring-2 ring-[var(--cms-accent)] ring-offset-4'
                : undefined
            }
          >
            <BlockView block={block} />
          </div>
        ))}
        {blocks.length === 0 && (
          <p className="py-16 text-center text-[var(--cms-muted)]">
            This page has no blocks yet.
          </p>
        )}
      </article>
    </>
  )

  return (
    <SiteShell nav={pageNav(pages)}>
      <div className={isAdmin ? 'pb-28' : undefined}>
        {variant === 'docs' ? (
          <DocsLayout pages={docPages(pages)} currentId={id}>
            {article}
          </DocsLayout>
        ) : (
          <div
            className="mx-auto w-full"
            style={{ maxWidth: 'var(--cms-content-width)' }}
          >
            {article}
          </div>
        )}
      </div>

      {/* On-page agent bar (admins only) */}
      {isAdmin && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--cms-border)] bg-[var(--cms-surface)]/95 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center gap-2 px-6 py-3">
            {proposed ? (
              <>
                <span className="flex-1 text-sm font-medium text-[var(--cms-accent)]">
                  Proposed changes shown above — approve to publish.
                </span>
                <button
                  onClick={onApprove}
                  disabled={busy !== null}
                  className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                >
                  {busy === 'save' ? 'Saving…' : 'Approve & publish'}
                </button>
                <button
                  onClick={() => setProposed(null)}
                  disabled={busy !== null}
                  className="rounded-md px-4 py-2 text-sm font-medium text-[var(--cms-fg)] ring-1 ring-[var(--cms-border)]"
                >
                  Reject
                </button>
              </>
            ) : (
              <>
                <input
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void onEdit()
                  }}
                  placeholder="Edit this page with AI — e.g. “add a FAQ section and a call to action”"
                  className="flex-1 rounded-md border border-[var(--cms-border)] bg-[var(--cms-surface)] px-3 py-2 text-sm"
                />
                <button
                  onClick={onEdit}
                  disabled={busy !== null || instruction.trim() === ''}
                  className="rounded-md px-4 py-2 text-sm font-medium disabled:opacity-40"
                  style={{
                    background: 'var(--cms-accent)',
                    color: 'var(--cms-accent-fg)',
                  }}
                >
                  {busy === 'edit' ? 'Editing…' : 'Edit page'}
                </button>
              </>
            )}
          </div>
          {error && (
            <p className="mx-auto max-w-3xl px-6 pb-2 text-xs text-red-600">
              {error}
            </p>
          )}
        </div>
      )}
    </SiteShell>
  )
}
