/**
 * Editor sidebar controls for `defineCms({ i18n })` locales: the document's
 * locale, a link to the document it translates, and "Add translation".
 */
import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { adminPath, contentLocales } from '@tanstack/cms-core'
import { adminT } from '../../lib/i18n'

export function LocaleControls({
  collectionName,
  id,
  locale,
  translationOf,
  existing,
  canCreate,
  onLocaleChange,
}: {
  collectionName: string
  id: string
  locale: string
  /** Canonical document id, when this document is a translation. */
  translationOf: string
  /** Locales that already have a variant of this document. */
  existing: ReadonlyArray<string>
  canCreate: boolean
  onLocaleChange: (code: string) => void
}) {
  const navigate = useNavigate()
  const [target, setTarget] = useState('')
  const i18n = contentLocales()
  if (!i18n) return null

  const canonicalId = translationOf || id
  const labelOf = (code: string) =>
    i18n.locales.find((l) => l.code === code)?.label ?? code
  const missing = i18n.locales.filter(
    (l) => l.code !== locale && !existing.includes(l.code),
  )
  const known = i18n.locales.some((l) => l.code === locale)

  const addTranslation = () => {
    if (!target) return
    void navigate({
      to: adminPath('/edit/$collection/$id'),
      params: { collection: collectionName, id: `${canonicalId}-${target}` },
      search: { locale: target, translationOf: canonicalId },
    } as never)
  }

  return (
    <div className="space-y-2 text-xs">
      <label className="block">
        <span className="mb-1 block font-medium text-neutral-600">
          {adminT('editor.locale')}
        </span>
        <select
          value={locale}
          onChange={(e) => onLocaleChange(e.target.value)}
          className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs"
        >
          {!known && <option value={locale}>{locale}</option>}
          {i18n.locales.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label ? `${l.label} (${l.code})` : l.code}
            </option>
          ))}
        </select>
      </label>

      {translationOf && (
        <p>
          <span className="font-medium text-neutral-600">
            {adminT('editor.translationOf')}
          </span>{' '}
          <Link
            to={adminPath('/edit/$collection/$id')}
            params={{ collection: collectionName, id: translationOf }}
            className="text-indigo-600 hover:underline"
          >
            {translationOf}
          </Link>
        </p>
      )}

      {canCreate && missing.length > 0 && (
        <div className="flex gap-1.5">
          <select
            aria-label={adminT('editor.addTranslation')}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs"
          >
            <option value="">{adminT('editor.addTranslation')}…</option>
            {missing.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label ?? l.code}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!target}
            onClick={addTranslation}
            className="rounded-md border border-neutral-300 px-2 py-1 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
          >
            {target
              ? adminT('editor.addTranslationIn', { locale: labelOf(target) })
              : adminT('editor.addTranslation')}
          </button>
        </div>
      )}
    </div>
  )
}
