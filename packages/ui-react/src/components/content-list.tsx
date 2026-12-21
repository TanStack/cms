/**
 * Admin list view for one collection: configurable columns, sortable headers,
 * row selection with bulk publish / unpublish / delete, and the create form.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import {
  adminPath,
  canReadField,
  contentLocales,
  emptyDoc,
  getSlugField,
  isCollectionReadOnly,
} from '@tanstack/cms-core'
import { bulkDocuments, save } from '@tanstack/cms-api/start'
import { useCan, useCmsAuth } from '../lib/auth'
import { requireCollection } from '../lib/collection'
import { adminLocale, adminT } from '../lib/i18n'
import { fieldCellFor } from '../lib/renderers'
import type { CmsRenderers } from '../lib/renderers'
import type {
  CmsSession,
  Collection,
  Doc,
  Field,
  JsonValue,
} from '@tanstack/cms-core'
import type { DocSummary } from '@tanstack/cms-core/server'

const COLUMN_TYPES = new Set<Field['type']>([
  'text',
  'number',
  'boolean',
  'select',
  'multiselect',
  'relation',
  'date',
  'datetime',
  'slug',
  'email',
  'url',
  'color',
])

/**
 * Fields of the named collection that can be shown as list columns (short
 * scalar values, and custom field types with a list cell in `renderers` or the
 * bound renderers module), minus those `session` may not read. Per-document
 * read rules are checked with no document.
 */
export function columnFields(
  collection: string,
  session?: CmsSession,
  renderers?: CmsRenderers,
): Array<Field> {
  return columnFieldsOf(requireCollection(collection), session, renderers)
}

function columnFieldsOf(
  collection: Collection,
  session: CmsSession | undefined,
  renderers: CmsRenderers | undefined,
): Array<Field> {
  return collection.fields.filter(
    (f) =>
      (COLUMN_TYPES.has(f.type) || fieldCellFor(f.type, renderers)) &&
      f.name !== collection.titleField &&
      (!session || canReadField(f, session, null)),
  )
}

function ColumnCell({
  field,
  value,
  renderers,
}: {
  field: Field | undefined
  value: JsonValue | undefined
  renderers: CmsRenderers | undefined
}) {
  const Cell = field ? fieldCellFor(field.type, renderers) : undefined
  if (Cell && field && value !== undefined) {
    return <Cell field={field} value={value} />
  }
  return <>{formatValue(field, value)}</>
}

export type StatusFilter = 'all' | 'published' | 'draft' | 'scheduled' | 'trash'

/** Search params of the admin content list route. */
export interface ContentSearch {
  collection?: string
  q?: string
  status?: StatusFilter
  /** Only documents in this locale (`defineCms({ i18n })` codes). */
  locale?: string
  /** Only documents assigned to the current user. */
  assignedToMe?: boolean
  page?: number
  sort?: string
  dir?: 'asc' | 'desc'
}

export interface ListSort {
  field: string
  dir: 'asc' | 'desc'
}

/** The named collection's `admin.defaultSort`, else most recently updated first. */
export function defaultSort(collection: string): ListSort {
  const s = requireCollection(collection).admin?.defaultSort
  return s
    ? { field: s.field, dir: s.dir ?? 'asc' }
    : { field: 'updatedAt', dir: 'desc' }
}

const storageKey = (collection: string) => `tanstack-cms:columns:${collection}`

/** Visible column names: the editor's saved choice, else `collection.admin.columns`. */
function useVisibleColumns(
  collection: Collection,
  renderers: CmsRenderers | undefined,
): [Array<string>, (next: Array<string>) => void] {
  const names = columnFieldsOf(collection, useCmsAuth(), renderers)
    .map((f) => f.name)
    .join('\n')
  const available = useMemo(() => (names ? names.split('\n') : []), [names])
  const initial = (collection.admin?.columns ?? []).filter((c) =>
    available.includes(c),
  )
  const [columns, setColumns] = useState<Array<string>>(initial)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey(collection.name))
      if (saved) {
        const parsed = JSON.parse(saved) as unknown
        if (Array.isArray(parsed)) {
          setColumns(
            parsed.filter(
              (c): c is string =>
                typeof c === 'string' && available.includes(c),
            ),
          )
        }
      }
    } catch {
      // Ignore unreadable storage.
    }
  }, [collection.name, available])
  const update = (next: Array<string>) => {
    setColumns(next)
    try {
      localStorage.setItem(storageKey(collection.name), JSON.stringify(next))
    } catch {
      // Ignore unwritable storage.
    }
  }
  return [columns.filter((c) => available.includes(c)), update]
}

function formatValue(field: Field | undefined, value: JsonValue | undefined) {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'boolean') return value ? '✓' : '✗'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  if (
    typeof value === 'string' &&
    (field?.type === 'date' || field?.type === 'datetime')
  ) {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat(adminLocale(), {
        dateStyle: 'medium',
        ...(field.type === 'datetime' ? { timeStyle: 'short' } : {}),
      }).format(d)
    }
  }
  return String(value)
}

function formatUpdated(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat(adminLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d)
}

function ColumnPicker({
  collection,
  columns,
  onChange,
  renderers,
}: {
  collection: Collection
  columns: Array<string>
  onChange: (next: Array<string>) => void
  renderers: CmsRenderers | undefined
}) {
  const fields = columnFieldsOf(collection, useCmsAuth(), renderers)
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const el = ref.current
      if (el?.open && !el.contains(e.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [])
  if (fields.length === 0) return null
  return (
    <details
      ref={ref}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && ref.current?.open) {
          ref.current.open = false
          ref.current.querySelector('summary')?.focus()
        }
      }}
    >
      <summary className="cursor-pointer list-none rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--cms-admin-fg)] ring-1 ring-[var(--cms-admin-border-strong)] hover:bg-[var(--cms-admin-hover)]">
        {adminT('content.columns')}
      </summary>
      <fieldset className="absolute right-0 z-20 mt-1 w-56 space-y-1 rounded-md border border-[var(--cms-admin-border)] bg-[var(--cms-admin-surface)] p-2 text-[var(--cms-admin-fg)] shadow-lg">
        <legend className="sr-only">{adminT('content.columns')}</legend>
        {fields.map((f) => (
          <label
            key={f.name}
            className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-[var(--cms-admin-hover)]"
          >
            <input
              type="checkbox"
              checked={columns.includes(f.name)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? fields
                        .map((x) => x.name)
                        .filter((n) => n === f.name || columns.includes(n))
                    : columns.filter((c) => c !== f.name),
                )
              }
            />
            {f.label}
          </label>
        ))}
      </fieldset>
    </details>
  )
}

function SortHeader({
  label,
  field,
  sort,
  sortable,
  onSort,
}: {
  label: string
  field: string
  sort: ListSort
  sortable: boolean
  onSort: (field: string) => void
}) {
  const active = sort.field === field
  return (
    <th
      scope="col"
      aria-sort={
        active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
      }
      className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-[var(--cms-admin-muted)]"
    >
      {sortable ? (
        <button
          type="button"
          onClick={() => onSort(field)}
          aria-label={adminT('content.sortBy', { column: label })}
          className="inline-flex items-center gap-1 uppercase hover:text-[var(--cms-admin-fg-strong)]"
        >
          {label}
          <span aria-hidden="true" className="text-neutral-500">
            {active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
          </span>
        </button>
      ) : (
        label
      )}
    </th>
  )
}

function StatusBadge({ item }: { item: DocSummary }) {
  if (item.deletedAt) {
    return (
      <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
        {adminT('content.status.trash')}
      </span>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {item.pending && (
        <span className="rounded bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700">
          {adminT('content.awaitingReview')}
        </span>
      )}
      {item.scheduled && item.publishAt ? (
        <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
          {adminT('content.scheduledOn', { date: item.publishAt.slice(0, 10) })}
        </span>
      ) : (
        <span
          className={
            item.published
              ? 'rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700'
              : 'text-xs text-[var(--cms-admin-muted)]'
          }
        >
          {item.published
            ? adminT('content.status.published')
            : adminT('content.status.draft')}
        </span>
      )}
      {item.assignee && (
        <span
          className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
          title={adminT('assignee.label')}
        >
          @{item.assignee}
        </span>
      )}
      {item.openComments ? (
        <span
          className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-600"
          title={adminT('comments.title')}
        >
          {adminT('comments.titleCount', { count: item.openComments })}
        </span>
      ) : null}
    </span>
  )
}

type BulkAction = 'publish' | 'unpublish' | 'delete' | 'restore' | 'purge'

function BulkBar({
  collection,
  selected,
  onDone,
  setMessage,
  trash,
}: {
  collection: Collection
  selected: Array<string>
  onDone: () => void
  setMessage: (message: string | null) => void
  /** The trash view: offers restore / purge instead of publish / delete. */
  trash?: boolean
}) {
  const router = useRouter()
  const canPublish = useCan('publish', collection.name)
  const canDelete = useCan('delete', collection.name)
  const [busy, setBusy] = useState<BulkAction | null>(null)

  async function run(action: BulkAction) {
    if (
      (action === 'delete' || action === 'purge') &&
      !window.confirm(
        adminT(
          action === 'purge'
            ? 'content.bulk.confirmPurge'
            : 'content.bulk.confirmDelete',
          { count: selected.length },
        ),
      )
    ) {
      return
    }
    setBusy(action)
    setMessage(null)
    try {
      const res = await bulkDocuments({
        data: { collection: collection.name, ids: selected, action },
      })
      const ok = res.results.filter((r) => r.ok).length
      const failures = res.results.filter((r) => !r.ok)
      setMessage(
        adminT('content.bulk.done', {
          action: adminT(`content.bulk.${action}`),
          ok,
          failed: failures.length,
        }) +
          (failures.length
            ? ` ${failures.map((f) => `${f.id}: ${f.error?.message ?? ''}`).join('; ')}`
            : ''),
      )
      await router.invalidate()
      if (failures.length === 0) onDone()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const button =
    'rounded-md px-2.5 py-1 text-xs font-medium ring-1 disabled:opacity-40'
  return (
    <div
      role="toolbar"
      aria-label={adminT('content.selected', { count: selected.length })}
      className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-indigo-50 px-3 py-2 text-sm"
    >
      <span className="font-medium text-indigo-900">
        {adminT('content.selected', { count: selected.length })}
      </span>
      {trash ? (
        canDelete && (
          <>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('restore')}
              className={`${button} bg-white text-emerald-700 ring-emerald-200 hover:bg-emerald-50`}
            >
              {adminT('content.bulk.restore')}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('purge')}
              className={`${button} bg-white text-red-700 ring-red-200 hover:bg-red-50`}
            >
              {adminT('content.bulk.purge')}
            </button>
          </>
        )
      ) : (
        <>
          {canPublish && (
            <>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void run('publish')}
                className={`${button} bg-white text-neutral-800 ring-neutral-300 hover:bg-neutral-50`}
              >
                {adminT('content.bulk.publish')}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void run('unpublish')}
                className={`${button} bg-white text-neutral-800 ring-neutral-300 hover:bg-neutral-50`}
              >
                {adminT('content.bulk.unpublish')}
              </button>
            </>
          )}
          {canDelete && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('delete')}
              className={`${button} bg-white text-red-700 ring-red-200 hover:bg-red-50`}
            >
              {adminT('content.bulk.delete')}
            </button>
          )}
        </>
      )}
      <button
        type="button"
        onClick={onDone}
        className="ml-auto text-xs text-indigo-700 hover:underline"
      >
        {adminT('content.bulk.clear')}
      </button>
    </div>
  )
}

export function CollectionSection({
  collection: collectionName,
  items,
  total,
  focused,
  page,
  pageSize,
  sort,
  status = 'all',
  renderers,
}: {
  /** The collection's name. */
  collection: string
  items: Array<DocSummary>
  total: number
  focused: boolean
  page: number
  pageSize: number
  sort: ListSort
  status?: StatusFilter
  /** List cells (`fieldTypes`) to use over the ones bound through `createRoutes(definition, { renderers })`. */
  renderers?: CmsRenderers
}) {
  const collection = requireCollection(collectionName)
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<Array<string>>([])
  const [bulkMessage, setBulkMessage] = useState<string | null>(null)
  const [columns, setColumns] = useVisibleColumns(collection, renderers)
  const canCreate = useCan('create', collection.name)
  const canPublish = useCan('publish', collection.name)
  const canDelete = useCan('delete', collection.name)
  const trash = status === 'trash'
  const selectable =
    !collection.isSingleton && (trash ? canDelete : canPublish || canDelete)
  const singletonId = items[0]?.id ?? collection.name
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const fieldsByName = new Map(collection.fields.map((f) => [f.name, f]))
  const titleLabel =
    fieldsByName.get(collection.titleField)?.label ??
    adminT('content.column.title')

  const ids = items.map((i) => i.id)
  useEffect(() => {
    setSelected((prev) => prev.filter((id) => ids.includes(id)))
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- reset only when the page's ids change
  }, [ids.join('\u0000')])

  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id))
  const onSort = (field: string) =>
    void navigate({
      to: adminPath('/content'),
      search: (prev: ContentSearch) => ({
        ...prev,
        sort: field,
        dir: (sort.field === field && sort.dir === 'asc'
          ? 'desc'
          : 'asc') as ListSort['dir'],
        page: undefined,
      }),
    })

  return (
    <section aria-labelledby={`col-${collection.name}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id={`col-${collection.name}`} className="text-lg font-semibold">
            {collection.label}
          </h2>
          <span className="text-xs text-neutral-500">{total}</span>
          {collection.isSingleton && (
            <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-600">
              {adminT('content.singleton')}
            </span>
          )}
          {isCollectionReadOnly(collection) && (
            <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-600">
              {adminT('content.readOnly')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!collection.isSingleton && (
            <ColumnPicker
              collection={collection}
              columns={columns}
              onChange={setColumns}
              renderers={renderers}
            />
          )}
          {collection.isSingleton ? (
            <Link
              to={adminPath('/edit/$collection/$id')}
              params={{ collection: collection.name, id: singletonId }}
              className="rounded-md bg-[var(--cms-admin-active-bg)] px-3 py-1.5 text-xs font-medium text-[var(--cms-admin-active-fg)] hover:opacity-90"
            >
              {adminT('content.editSingleton', { label: collection.label })}
            </Link>
          ) : canCreate ? (
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              aria-expanded={creating}
              className="rounded-md bg-[var(--cms-admin-active-bg)] px-3 py-1.5 text-xs font-medium text-[var(--cms-admin-active-fg)] hover:opacity-90"
            >
              {creating
                ? adminT('content.cancel')
                : adminT('content.new', { label: collection.label })}
            </button>
          ) : null}
        </div>
      </div>

      {creating && (
        <CreateForm
          collection={collection}
          onCancel={() => setCreating(false)}
        />
      )}

      {selected.length > 0 && (
        <BulkBar
          collection={collection}
          selected={selected}
          onDone={() => setSelected([])}
          setMessage={setBulkMessage}
          trash={trash}
        />
      )}
      <p
        role="status"
        aria-live="polite"
        className="mb-2 text-xs text-neutral-600 empty:hidden"
      >
        {bulkMessage}
      </p>

      <div className="overflow-x-auto rounded-lg border border-[var(--cms-admin-border)] bg-[var(--cms-admin-surface)] text-[var(--cms-admin-fg)]">
        <table className="w-full text-sm">
          <caption className="sr-only">{collection.label}</caption>
          <thead className="border-b border-[var(--cms-admin-border)] bg-[var(--cms-admin-surface-2)]">
            <tr>
              {selectable && (
                <th scope="col" className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={adminT('content.selectAll')}
                    checked={allSelected}
                    onChange={(e) => setSelected(e.target.checked ? ids : [])}
                  />
                </th>
              )}
              <SortHeader
                label={titleLabel}
                field="title"
                sort={sort}
                sortable={focused}
                onSort={onSort}
              />
              {columns.map((name) => (
                <SortHeader
                  key={name}
                  label={fieldsByName.get(name)?.label ?? name}
                  field={name}
                  sort={sort}
                  sortable={focused}
                  onSort={onSort}
                />
              ))}
              <th
                scope="col"
                className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-[var(--cms-admin-muted)]"
              >
                {adminT('content.column.status')}
              </th>
              <SortHeader
                label={adminT('content.column.updated')}
                field="updatedAt"
                sort={sort}
                sortable={focused}
                onSort={onSort}
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--cms-admin-border)]">
            {items.map((item) => {
              const checked = selected.includes(item.id)
              return (
                <tr
                  key={item.id}
                  className={
                    checked
                      ? 'bg-[var(--cms-admin-accent-soft)]'
                      : 'hover:bg-[var(--cms-admin-hover)]'
                  }
                >
                  {selectable && (
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={adminT('content.selectRow', {
                          title: item.title,
                        })}
                        checked={checked}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked
                              ? [...prev, item.id]
                              : prev.filter((id) => id !== item.id),
                          )
                        }
                      />
                    </td>
                  )}
                  <td className="px-3 py-2.5">
                    <Link
                      to={adminPath('/edit/$collection/$id')}
                      params={{ collection: collection.name, id: item.id }}
                      className="font-medium hover:underline focus-visible:outline-2 focus-visible:outline-indigo-500"
                    >
                      {item.title}
                    </Link>
                    {item.locale &&
                      item.locale !==
                        (contentLocales()?.defaultLocale ?? 'en') && (
                        <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium uppercase text-indigo-700">
                          {item.locale}
                        </span>
                      )}
                    {typeof item.revision === 'number' && (
                      <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600">
                        v{item.revision}
                      </span>
                    )}
                  </td>
                  {columns.map((name) => (
                    <td
                      key={name}
                      className="max-w-[16rem] truncate px-3 py-2.5 text-[var(--cms-admin-fg)]"
                    >
                      <ColumnCell
                        field={fieldsByName.get(name)}
                        value={item.values?.[name]}
                        renderers={renderers}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-2.5">
                    <StatusBadge item={item} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[var(--cms-admin-muted)]">
                    {formatUpdated(item.updatedAt)}
                  </td>
                </tr>
              )
            })}
            {items.length === 0 && (
              <tr>
                <td
                  colSpan={columns.length + (selectable ? 4 : 3)}
                  className="px-4 py-3 text-sm text-[var(--cms-admin-muted)]"
                >
                  {adminT('content.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!focused && total > items.length && (
        <Link
          to={adminPath('/content')}
          search={(prev: ContentSearch) => ({
            ...prev,
            collection: collection.name,
            page: undefined,
          })}
          className="mt-2 inline-block text-xs font-medium text-indigo-600 hover:underline"
        >
          {adminT('content.viewAll', {
            total,
            label: collection.label.toLowerCase(),
          })}
        </Link>
      )}

      {focused && pageCount > 1 && (
        <nav
          aria-label={adminT('content.pagination')}
          className="mt-3 flex items-center justify-between text-xs text-neutral-600"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() =>
              void navigate({
                to: adminPath('/content'),
                search: (prev: ContentSearch) => ({
                  ...prev,
                  page: page - 1 > 1 ? page - 1 : undefined,
                }),
              })
            }
            className="rounded-md px-2.5 py-1 ring-1 ring-neutral-300 disabled:opacity-40"
          >
            {adminT('content.previous')}
          </button>
          <span aria-live="polite">
            {adminT('content.pageOf', { page, count: pageCount })}
          </span>
          <button
            type="button"
            disabled={page >= pageCount}
            onClick={() =>
              void navigate({
                to: adminPath('/content'),
                search: (prev: ContentSearch) => ({ ...prev, page: page + 1 }),
              })
            }
            className="rounded-md px-2.5 py-1 ring-1 ring-neutral-300 disabled:opacity-40"
          >
            {adminT('content.next')}
          </button>
        </nav>
      )}
    </section>
  )
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function CreateForm({
  collection,
  onCancel,
}: {
  collection: Collection
  onCancel: () => void
}) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [id, setId] = useState('')
  const [idTouched, setIdTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    const cleanTitle = title.trim()
    const cleanId = slugify(id || cleanTitle)
    if (!cleanId) {
      setError(adminT('content.create.invalidId'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const initialDoc: Doc = {
        ...emptyDoc(collection),
        [collection.titleField]: cleanTitle || cleanId,
      }
      const slugField = getSlugField(collection)
      if (slugField && !initialDoc[slugField]) {
        initialDoc[slugField] = cleanId
      }
      await save({
        data: {
          collection: collection.name,
          id: cleanId,
          create: true,
          doc: initialDoc,
        },
      })
      await router.invalidate()
      await router.navigate({
        to: adminPath('/edit/$collection/$id'),
        params: { collection: collection.name, id: cleanId },
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : adminT('content.create.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
      className="mb-3 space-y-2.5 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3"
    >
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="block text-xs">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('content.create.title')}
          </span>
          <input
            autoFocus
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              if (!idTouched) setId(slugify(e.target.value))
            }}
            placeholder={adminT('content.create.titlePlaceholder', {
              label: collection.label.toLowerCase(),
            })}
            className="w-full rounded-md border border-neutral-300 bg-[var(--cms-admin-surface)] px-2.5 py-1.5 text-sm text-[var(--cms-admin-fg)] outline-none focus:border-indigo-500"
          />
        </label>
        <label className="block text-xs">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('content.create.id')}
          </span>
          <input
            type="text"
            value={id}
            onChange={(e) => {
              setIdTouched(true)
              setId(slugify(e.target.value))
            }}
            placeholder={adminT('content.create.idPlaceholder')}
            className="w-full rounded-md border border-neutral-300 bg-[var(--cms-admin-surface)] px-2.5 py-1.5 font-mono text-sm text-[var(--cms-admin-fg)] outline-none focus:border-indigo-500"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
        >
          {adminT('content.cancel')}
        </button>
        <button
          type="submit"
          disabled={busy || !slugify(id || title.trim())}
          className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
        >
          {busy
            ? adminT('content.create.busy')
            : adminT('content.create.submit')}
        </button>
      </div>
    </form>
  )
}
