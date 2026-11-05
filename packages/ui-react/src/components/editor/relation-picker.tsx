/**
 * Search-as-you-type picker for `relation` fields. Options come from the
 * server one page at a time, so target collections of any size work.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { collections } from '@tanstack/cms-core'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import { adminT } from '../../lib/i18n'
import type { Field } from '@tanstack/cms-core'

/** Options shown per search. */
export const RELATION_PAGE_SIZE = 20

export interface RelationOption {
  id: string
  title: string
}

export type RelationSearch = (
  collection: string,
  query: string,
  limit: number,
) => Promise<{ items: Array<RelationOption>; total: number }>

const serverSearch: RelationSearch = async (collection, query, limit) => {
  const { items, total } = await listDocumentSummaries({
    data: { collection, search: query || undefined, limit },
  })
  return { items: items.map((i) => ({ id: i.id, title: i.title })), total }
}

/** Swap the search backend (tests, custom admin shells). */
export const RelationSearchContext = createContext<RelationSearch>(serverSearch)

export function RelationPicker({
  field,
  value,
  titles,
  onChange,
  labelId,
  ring,
}: {
  field: Field
  value: unknown
  /** Known `id → title` for the target collection (the selected documents). */
  titles: Record<string, string>
  onChange: (next: string | Array<string>) => void
  labelId: string
  ring: string
}) {
  const search = useContext(RelationSearchContext)
  const target = field.collection ?? ''
  const targetLabel = collections()[target]?.label ?? target
  const many = Boolean(field.many)
  const selected = many
    ? Array.isArray(value)
      ? value.map(String)
      : []
    : typeof value === 'string' && value
      ? [value]
      : []

  const listId = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<Array<RelationOption>>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const seq = useRef(0)

  useEffect(() => {
    if (!open) return
    const run = ++seq.current
    setLoading(true)
    const timer = setTimeout(() => {
      search(target, query.trim(), RELATION_PAGE_SIZE)
        .then((res) => {
          if (run !== seq.current) return
          setResults(res.items)
          setTotal(res.total)
          setActive(0)
        })
        .catch(() => {
          if (run === seq.current) setResults([])
        })
        .finally(() => {
          if (run === seq.current) setLoading(false)
        })
    }, 200)
    return () => clearTimeout(timer)
  }, [open, query, target, search])

  const titleOf = (id: string) => picked[id] ?? titles[id] ?? id

  const choose = (option: RelationOption) => {
    setPicked((p) => ({ ...p, [option.id]: option.title }))
    if (many) {
      onChange(
        selected.includes(option.id)
          ? selected.filter((x) => x !== option.id)
          : [...selected, option.id],
      )
      setQuery('')
    } else {
      onChange(option.id)
      setQuery('')
      setOpen(false)
    }
  }

  const remove = (id: string) =>
    onChange(many ? selected.filter((x) => x !== id) : '')

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) setOpen(true)
      else setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && open && results[active]) {
      e.preventDefault()
      choose(results[active])
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
    }
  }

  const activeId =
    open && results[active] ? `${listId}-${results[active].id}` : undefined

  return (
    <div className={`relative rounded-md border bg-white p-2 ${ring}`}>
      {selected.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {selected.map((id) => (
            <li
              key={id}
              className="flex items-center gap-1 rounded-md bg-indigo-50 py-0.5 pr-1 pl-2 text-xs font-medium text-indigo-800 ring-1 ring-indigo-200"
            >
              <span>
                {titleOf(id)}{' '}
                <span className="font-normal text-indigo-600">({id})</span>
              </span>
              <button
                type="button"
                onClick={() => remove(id)}
                aria-label={adminT('field.relationRemove', {
                  title: titleOf(id),
                })}
                className="rounded px-1 hover:bg-indigo-100"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        type="text"
        role="combobox"
        aria-labelledby={labelId}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        value={query}
        placeholder={adminT('field.relationSearch', { label: targetLabel })}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className="w-full text-sm outline-none"
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-neutral-200 bg-white text-sm shadow-lg">
          <ul
            id={listId}
            role="listbox"
            aria-labelledby={labelId}
            aria-multiselectable={many || undefined}
            className="max-h-64 overflow-y-auto py-1"
          >
            {results.map((option, i) => {
              const isSelected = selected.includes(option.id)
              return (
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(option)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex cursor-pointer items-center justify-between px-3 py-1.5 ${
                    i === active ? 'bg-indigo-50' : ''
                  }`}
                >
                  <span>
                    {option.title}{' '}
                    <span className="text-xs text-neutral-600">
                      ({option.id})
                    </span>
                  </span>
                  {isSelected && <span aria-hidden="true">✓</span>}
                </li>
              )
            })}
          </ul>
          <p
            role="status"
            className="border-t border-neutral-100 px-3 py-1.5 text-xs text-neutral-500 empty:hidden"
          >
            {loading
              ? adminT('media.loading')
              : results.length === 0
                ? adminT(
                    query.trim()
                      ? 'field.relationNoMatches'
                      : 'field.relationEmpty',
                    {
                      label: targetLabel,
                    },
                  )
                : total > results.length
                  ? adminT('field.relationMore', { count: results.length })
                  : ''}
          </p>
        </div>
      )}
    </div>
  )
}
