/**
 * Form inputs for every field type in the document editor, including the
 * nested `group`, `array`, and `blocks` editors.
 */
import { useEffect, useId, useRef, useState } from 'react'
import {
  blockTypeMap,
  blockTypes,
  canReadField,
  canWriteField,
  collections,
  contentLocales,
  emptyArrayItem,
  emptyBlock,
  isBuiltInFieldType,
  isFieldVisible,
  isLocalizedValue,
  makeLocalizedValue,
  normalizeFieldOptions,
} from '@tanstack/cms-core'
import { MarkdownEditor } from '../markdown-editor'
import { adminT } from '../../lib/i18n'
import {
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from '../../lib/datetime'
import { fieldInputFor } from '../../lib/renderers'
import type { CmsRenderers } from '../../lib/renderers'
import { RelationPicker } from './relation-picker'
import type { RelationSearch } from './relation-picker'
import type {
  Block,
  CmsSession,
  Doc,
  Field,
  JsonValue,
} from '@tanstack/cms-core'
import { ImageField } from './image-field'

function FieldHeader({ field, id }: { field: Field; id?: string }) {
  const required = (field as { required?: boolean }).required
  const description = (field as { description?: string }).description
  return (
    <div className="mb-1">
      <span id={id} className="block text-sm font-medium text-neutral-700">
        {field.label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </span>
      {description && <p className="text-xs text-neutral-500">{description}</p>}
    </div>
  )
}

function JsonFieldInput({
  value,
  ring,
  onChange,
}: {
  value: JsonValue
  ring: string
  onChange: (v: JsonValue) => void
}) {
  const formatJsonValue = (val: JsonValue): string => {
    if (val === undefined || val === null || val === '') return ''
    if (typeof val === 'string') {
      try {
        return JSON.stringify(JSON.parse(val), null, 2)
      } catch {
        return val
      }
    }
    return JSON.stringify(val, null, 2)
  }

  const [text, setText] = useState<string>(() => formatJsonValue(value))
  const [jsonError, setJsonError] = useState<string | null>(null)
  const lastCommittedRef = useRef<string>(JSON.stringify(value))

  useEffect(() => {
    const serialized = JSON.stringify(value)
    if (serialized !== lastCommittedRef.current) {
      lastCommittedRef.current = serialized
      setText(formatJsonValue(value))
      setJsonError(null)
    }
  }, [value])

  const handleChange = (nextText: string) => {
    setText(nextText)
    if (nextText.trim() === '') {
      setJsonError(null)
      lastCommittedRef.current = JSON.stringify({})
      onChange({})
      return
    }
    try {
      const parsed = JSON.parse(nextText) as JsonValue
      setJsonError(null)
      lastCommittedRef.current = JSON.stringify(parsed)
      onChange(parsed)
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : 'Invalid JSON syntax.')
    }
  }

  const handleBlur = () => {
    if (!jsonError && text.trim() !== '') {
      try {
        const parsed = JSON.parse(text)
        setText(JSON.stringify(parsed, null, 2))
      } catch {
        // leave as-is if invalid
      }
    }
  }

  return (
    <div className="space-y-1">
      <textarea
        rows={6}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        placeholder="{}"
        className={`w-full rounded-md border bg-neutral-50 p-2.5 font-mono text-xs ${
          jsonError ? 'border-red-400 ring-1 ring-red-200' : ring
        }`}
      />
      {jsonError && (
        <p className="text-xs text-red-600">
          {adminT('field.invalidJson', { error: jsonError })}
        </p>
      )}
    </div>
  )
}

/**
 * Field-level access for nested sub-fields: the session and the document the
 * rules see (the stored document, or the new one on create), matching the
 * server's `redactDoc` / `protectWrite`.
 */
export interface FieldAccessContext {
  session: CmsSession
  doc: Doc | null
}

/** Props of `FieldInput`. */
export interface FieldInputComponentProps {
  field: Field
  value: JsonValue
  store?: Record<string, Record<string, Doc>>
  changed: boolean
  onChange: (v: JsonValue) => void
  /** Render read-only: every control inside is disabled. */
  disabled?: boolean
  access?: FieldAccessContext
  /** A server validation message for this field, shown under the control. */
  error?: string
  /**
   * Search backend for `relation` fields, here and in nested group, array and
   * block fields. Default: `listDocumentSummaries`.
   */
  relationSearch?: RelationSearch
  /**
   * Custom inputs (`inputs`, `fieldTypes`) to use over the ones bound through
   * `createRoutes(definition, { renderers })`, here and in nested fields.
   */
  renderers?: CmsRenderers
}

/**
 * The `group` / `array` / block sub-fields visible in the editor: filtered by
 * field-level read `access` and by each field's `showWhen` condition, which is
 * resolved against `siblings` — the enclosing object (the group value, the
 * array item, or the block). Also reports whether each field is writable.
 */
function visibleSubFields(
  fields: ReadonlyArray<Field> | undefined,
  access: FieldAccessContext | undefined,
  siblings: Record<string, JsonValue | undefined> | undefined,
): Array<{ field: Field; writable: boolean }> {
  return (fields ?? [])
    .filter((f) => !access || canReadField(f, access.session, access.doc))
    .filter((f) => isFieldVisible(f, siblings))
    .map((f) => ({
      field: f,
      writable: !access || canWriteField(f, access.session, access.doc),
    }))
}

export function FieldInput(props: FieldInputComponentProps) {
  // A localized field renders a locale switcher around the normal control,
  // editing one locale's value at a time inside its per-locale value map.
  if (props.field.localized && contentLocales()) {
    return <LocalizedFieldInput {...props} />
  }
  return <FieldInputInner {...props} />
}

/**
 * Per-field locale affordance: a row of locale tabs, the active locale's value
 * fed into the field's normal control, and writes folded back into the stored
 * `LocalizedValue` map. Non-default locales are optional (they fall back on
 * read), so only the default locale carries the field's `required` marker.
 */
function LocalizedFieldInput(props: FieldInputComponentProps) {
  const i18n = contentLocales()
  const defaultLocale = i18n?.defaultLocale ?? 'en'
  const [active, setActive] = useState(defaultLocale)
  const values: Record<string, JsonValue> = isLocalizedValue(props.value)
    ? { ...props.value.values }
    : // Adopt a pre-localization plain value as the default locale's value.
      props.value === null || props.value === undefined
      ? {}
      : { [defaultLocale]: props.value }
  const localeValue = active in values ? (values[active] as JsonValue) : null
  const setLocaleValue = (next: JsonValue) => {
    props.onChange(makeLocalizedValue({ ...values, [active]: next }))
  }
  const locales = i18n?.locales ?? [{ code: defaultLocale }]
  return (
    <div className="space-y-1.5">
      <div
        role="tablist"
        aria-label={adminT('field.localeTabs', { label: props.field.label })}
        className="flex flex-wrap gap-1"
      >
        {locales.map((l) => {
          const filled = l.code in values && values[l.code] !== ''
          const isActive = l.code === active
          return (
            <button
              key={l.code}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActive(l.code)}
              className={
                isActive
                  ? 'rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-medium text-white'
                  : `rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      filled
                        ? 'bg-neutral-200 text-neutral-700'
                        : 'bg-neutral-100 text-neutral-600'
                    } hover:bg-neutral-200`
              }
            >
              {l.code === defaultLocale ? `${l.code} ★` : l.code}
            </button>
          )
        })}
      </div>
      <FieldInputInner
        {...props}
        // Only the default locale shows the field's `required` marker.
        field={
          active === defaultLocale
            ? props.field
            : { ...props.field, required: false }
        }
        value={localeValue}
        onChange={setLocaleValue}
      />
    </div>
  )
}

function FieldInputInner(props: FieldInputComponentProps) {
  const errorMessage = props.error ? (
    <p
      data-field-error={props.field.name}
      className="mt-1 text-xs text-red-600"
    >
      {props.error}
    </p>
  ) : null
  // One tree with or without a message: an error appearing on blur must not
  // remount the control the user is moving into.
  if (!props.disabled) {
    return (
      <div>
        <FieldControl {...props} />
        {errorMessage}
      </div>
    )
  }
  return (
    <fieldset disabled className="m-0 min-w-0 border-0 p-0">
      <FieldControl {...props} />
      <p className="mt-1 text-xs text-neutral-500">
        {adminT('editor.fieldReadOnly')}
      </p>
      {errorMessage}
    </fieldset>
  )
}

function FieldControl({
  field,
  value,
  store,
  changed,
  onChange,
  disabled,
  access,
  relationSearch,
  renderers,
}: FieldInputComponentProps) {
  const labelId = useId()
  const ring = changed
    ? 'border-indigo-400 ring-1 ring-indigo-200'
    : 'border-neutral-300'

  const fieldType = field.type as string

  const Input = fieldInputFor(field, renderers)
  if (Input) {
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <Input
          field={field}
          value={value}
          changed={changed}
          onChange={onChange}
          disabled={disabled}
        />
      </div>
    )
  }
  if (!isBuiltInFieldType(fieldType)) {
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <JsonFieldInput value={value} ring={ring} onChange={onChange} />
      </div>
    )
  }

  if (fieldType === 'blocks') {
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <BlockEditor
          value={Array.isArray(value) ? (value as Array<Block>) : []}
          store={store}
          disabled={disabled}
          access={access}
          relationSearch={relationSearch}
          renderers={renderers}
          onChange={onChange}
        />
      </div>
    )
  }

  if (fieldType === 'image') {
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <ImageField value={String(value ?? '')} onChange={(v) => onChange(v)} />
      </div>
    )
  }

  if (fieldType === 'group') {
    const obj =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Doc)
        : {}
    return (
      <fieldset
        className={`space-y-3 rounded-md border bg-neutral-50/50 p-3 ${ring}`}
      >
        <legend className="px-1 text-sm font-medium text-neutral-700">
          {field.label}
        </legend>
        {visibleSubFields(field.fields, access, obj).map(
          ({ field: sub, writable }) => (
            <FieldInput
              key={sub.name}
              field={sub}
              value={obj[sub.name] ?? null}
              store={store}
              changed={false}
              disabled={!disabled && !writable}
              access={access}
              relationSearch={relationSearch}
              renderers={renderers}
              onChange={(v) => onChange({ ...obj, [sub.name]: v })}
            />
          ),
        )}
      </fieldset>
    )
  }

  if (fieldType === 'array') {
    return (
      <ArrayFieldInput
        field={field}
        value={Array.isArray(value) ? (value as Array<Doc>) : []}
        store={store}
        ring={ring}
        disabled={disabled}
        access={access}
        relationSearch={relationSearch}
        renderers={renderers}
        onChange={onChange}
      />
    )
  }

  if (
    fieldType === 'textarea' ||
    fieldType === 'markdown' ||
    fieldType === 'richtext'
  ) {
    const isShortExcerpt =
      fieldType === 'textarea' &&
      (field.name === 'excerpt' || field.name === 'description')
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <MarkdownEditor
          value={String(value ?? '')}
          onChange={(v) => onChange(v)}
          label={field.label}
          fieldName={field.name}
          rows={isShortExcerpt ? 4 : 10}
          defaultMode={isShortExcerpt ? 'write' : 'split'}
          changed={changed}
          media={field.media}
        />
      </div>
    )
  }

  if (fieldType === 'json') {
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <JsonFieldInput value={value} ring={ring} onChange={onChange} />
      </div>
    )
  }

  if (fieldType === 'select') {
    const opts = normalizeFieldOptions(field.options)
    return (
      <label className="block">
        <FieldHeader field={field} />
        <select
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-md border bg-white p-2 ${ring}`}
        >
          <option value="">{adminT('field.select')}</option>
          {opts.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    )
  }

  if (fieldType === 'multiselect') {
    const opts = normalizeFieldOptions(field.options)
    const selected = Array.isArray(value) ? value.map(String) : []
    const toggle = (item: string) => {
      if (selected.includes(item)) {
        onChange(selected.filter((x) => x !== item))
      } else {
        onChange([...selected, item])
      }
    }
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <div
          className={`flex flex-wrap gap-2 rounded-md border bg-white p-2.5 ${ring}`}
        >
          {opts.map((opt) => {
            const active = selected.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggle(opt.value)}
                aria-pressed={active}
                className={
                  active
                    ? 'rounded-full bg-indigo-600 px-3 py-1 text-xs font-medium text-white'
                    : 'rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200'
                }
              >
                {opt.label}
              </button>
            )
          })}
          {opts.length === 0 && (
            <input
              type="text"
              value={selected.join(', ')}
              placeholder={adminT('field.tagsPlaceholder')}
              onChange={(e) =>
                onChange(
                  e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                )
              }
              className="w-full text-sm outline-none"
            />
          )}
        </div>
      </div>
    )
  }

  if (fieldType === 'relation') {
    const targetColName = field.collection ?? ''
    const titleField = collections()[targetColName]?.titleField ?? 'title'
    const titles = Object.fromEntries(
      Object.entries(store?.[targetColName] ?? {}).map(([docId, d]) => [
        docId,
        String(d[titleField] ?? docId),
      ]),
    )
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <FieldHeader field={field} id={labelId} />
        <RelationPicker
          field={field}
          value={value}
          titles={titles}
          onChange={onChange}
          labelId={labelId}
          ring={ring}
          search={relationSearch}
        />
      </div>
    )
  }

  if (fieldType === 'color') {
    const strVal = String(value ?? '')
    return (
      <label className="block">
        <FieldHeader field={field} />
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(strVal) ? strVal : '#000000'}
            onChange={(e) => onChange(e.target.value)}
            aria-label={adminT('field.colorPicker', { label: field.label })}
            className="h-9 w-12 cursor-pointer rounded border border-neutral-300"
          />
          <input
            type="text"
            value={strVal}
            placeholder="#1d4ed8"
            onChange={(e) => onChange(e.target.value)}
            className={`w-40 rounded-md border p-2 font-mono text-sm ${ring}`}
          />
        </div>
      </label>
    )
  }

  if (fieldType === 'slug' || fieldType === 'email' || fieldType === 'url') {
    return (
      <label className="block">
        <FieldHeader field={field} />
        <input
          type={
            fieldType === 'email'
              ? 'email'
              : fieldType === 'url'
                ? 'url'
                : 'text'
          }
          value={String(value ?? '')}
          placeholder={
            fieldType === 'slug'
              ? adminT('field.slugPlaceholder')
              : fieldType === 'url'
                ? adminT('field.urlPlaceholder')
                : undefined
          }
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-md border p-2 ${fieldType === 'slug' ? 'font-mono text-sm' : ''} ${ring}`}
        />
      </label>
    )
  }

  if (fieldType === 'date' || fieldType === 'datetime') {
    const strVal = String(value ?? '')
    const isDatetime = fieldType === 'datetime'
    const inputVal = isDatetime
      ? toDatetimeLocalValue(strVal)
      : strVal.slice(0, 10)
    return (
      <label className="block">
        <FieldHeader field={field} />
        <input
          type={isDatetime ? 'datetime-local' : 'date'}
          value={inputVal}
          onChange={(e) =>
            onChange(
              isDatetime
                ? fromDatetimeLocalValue(e.target.value)
                : e.target.value,
            )
          }
          className={`w-full rounded-md border p-2 ${ring}`}
        />
      </label>
    )
  }

  return (
    <label className="block">
      <FieldHeader field={field} />
      {fieldType === 'boolean' ? (
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4"
        />
      ) : (
        <input
          type={fieldType === 'number' ? 'number' : 'text'}
          value={
            fieldType === 'number' ? Number(value ?? 0) : String(value ?? '')
          }
          onChange={(e) =>
            onChange(
              fieldType === 'number' ? Number(e.target.value) : e.target.value,
            )
          }
          className={`w-full rounded-md border p-2 ${ring}`}
        />
      )}
    </label>
  )
}

function ArrayFieldInput({
  field,
  value,
  store,
  ring,
  disabled,
  access,
  relationSearch,
  renderers,
  onChange,
}: {
  field: Field
  value: Array<Doc>
  store?: Record<string, Record<string, Doc>>
  ring: string
  disabled?: boolean
  access?: FieldAccessContext
  relationSearch?: RelationSearch
  renderers?: CmsRenderers
  onChange: (v: JsonValue) => void
}) {
  const labelId = useId()
  const atMax = field.max !== undefined && value.length >= field.max
  const atMin = field.min !== undefined && value.length <= field.min
  const update = (i: number, item: Doc) =>
    onChange(value.map((x, idx) => (idx === i ? item : x)))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= value.length) return
    const next = [...value]
    ;[next[i], next[j]] = [next[j] as Doc, next[i] as Doc]
    onChange(next)
  }
  return (
    <div role="group" aria-labelledby={labelId} className="block">
      <FieldHeader field={field} id={labelId} />
      <ol className={`space-y-2 rounded-md border bg-white p-2.5 ${ring}`}>
        {value.map((item, i) => (
          <li
            key={i}
            className="space-y-2 rounded border border-neutral-200 p-2.5"
          >
            <div className="flex items-center justify-between text-xs text-neutral-500">
              <span>
                {field.label} {i + 1}
              </span>
              <span className="flex gap-1">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={adminT('field.moveItemUp', { n: i + 1 })}
                  className="rounded px-1.5 hover:bg-neutral-100 disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === value.length - 1}
                  aria-label={adminT('field.moveItemDown', { n: i + 1 })}
                  className="rounded px-1.5 hover:bg-neutral-100 disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((_, idx) => idx !== i))}
                  disabled={atMin}
                  aria-label={adminT('field.removeItem', { n: i + 1 })}
                  className="rounded px-1.5 text-red-600 hover:bg-red-50 disabled:opacity-30"
                >
                  ✕
                </button>
              </span>
            </div>
            {visibleSubFields(field.fields, access, item).map(
              ({ field: sub, writable }) => (
                <FieldInput
                  key={sub.name}
                  field={sub}
                  value={item[sub.name] ?? null}
                  store={store}
                  changed={false}
                  disabled={!disabled && !writable}
                  access={access}
                  relationSearch={relationSearch}
                  renderers={renderers}
                  onChange={(v) => update(i, { ...item, [sub.name]: v })}
                />
              ),
            )}
          </li>
        ))}
        <li>
          <button
            type="button"
            disabled={atMax}
            onClick={() => onChange([...value, emptyArrayItem(field)])}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
          >
            {adminT('field.addItem', { label: field.label.toLowerCase() })}
          </button>
        </li>
      </ol>
    </div>
  )
}

function BlockEditor({
  value,
  store,
  disabled,
  access,
  relationSearch,
  renderers,
  onChange,
}: {
  value: Array<Block>
  store?: Record<string, Record<string, Doc>>
  disabled?: boolean
  access?: FieldAccessContext
  relationSearch?: RelationSearch
  renderers?: CmsRenderers
  onChange: (v: Array<Block>) => void
}) {
  const [adding, setAdding] = useState(false)
  const update = (i: number, block: Block) =>
    onChange(value.map((b, idx) => (idx === i ? block : b)))
  const remove = (i: number) => onChange(value.filter((_, idx) => idx !== i))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= value.length) return
    const next = [...value]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const add = (type: string) => {
    onChange([...value, emptyBlock(type)])
    setAdding(false)
  }
  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="rounded-md border border-dashed border-neutral-300 px-3 py-6 text-center text-xs text-neutral-500">
          {adminT('field.noBlocks')}
        </p>
      )}
      {value.map((block, i) => (
        <BlockCard
          key={i}
          block={block}
          index={i}
          count={value.length}
          store={store}
          disabled={disabled}
          access={access}
          relationSearch={relationSearch}
          renderers={renderers}
          onChange={(b) => update(i, b)}
          onRemove={() => remove(i)}
          onMove={(d) => move(i, d)}
        />
      ))}
      <div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setAdding((a) => !a)}
          aria-expanded={adding}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
        >
          {adminT('field.addBlock')}
        </button>
        {adding && !disabled && (
          <div className="mt-1 flex flex-wrap gap-1">
            {blockTypes().map((bt) => (
              <button
                key={bt.type}
                type="button"
                disabled={disabled}
                onClick={() => add(bt.type)}
                className="rounded-md bg-neutral-100 px-2.5 py-1 text-xs hover:bg-neutral-200 disabled:opacity-40"
              >
                {bt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function BlockCard({
  block,
  index,
  count,
  store,
  disabled,
  access,
  relationSearch,
  renderers,
  onChange,
  onRemove,
  onMove,
}: {
  block: Block
  index: number
  count: number
  store?: Record<string, Record<string, Doc>>
  disabled?: boolean
  access?: FieldAccessContext
  relationSearch?: RelationSearch
  renderers?: CmsRenderers
  onChange: (b: Block) => void
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
}) {
  const bt = blockTypeMap()[block._type]
  const subFields = visibleSubFields(bt?.fields, access, block)
  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="rounded bg-neutral-200 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-neutral-600">
          {bt?.label ?? block._type}
        </span>
        <div className="flex gap-1 text-neutral-500">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={disabled || index === 0}
            aria-label={adminT('field.moveBlockUp', {
              label: bt?.label ?? block._type,
            })}
            className="px-1 disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={disabled || index === count - 1}
            aria-label={adminT('field.moveBlockDown', {
              label: bt?.label ?? block._type,
            })}
            className="px-1 disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label={adminT('field.removeBlock', {
              label: bt?.label ?? block._type,
            })}
            className="px-1 hover:text-red-600 disabled:opacity-30"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="space-y-3">
        {subFields.map(({ field: f, writable }) => (
          <FieldInput
            key={f.name}
            field={f}
            value={block[f.name]}
            store={store}
            changed={false}
            disabled={!disabled && !writable}
            access={access}
            relationSearch={relationSearch}
            renderers={renderers}
            onChange={(v) => onChange({ ...block, [f.name]: v })}
          />
        ))}
      </div>
    </div>
  )
}
