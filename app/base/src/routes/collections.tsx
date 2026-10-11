import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { callOp } from '@tanstack/cms-api/start'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import { BaseLayout } from '../ui'
import { fieldTypes } from '../schema-registry'
import { DATA_FIELD_MAX_DEPTH } from '@tanstack/cms-core'
import type {
  MetadataField,
  CollectionDefinition,
  SchemaEntry,
  SchemaRegistry,
  SchemaPreview,
} from '../schema-registry'

export const Route = createFileRoute('/collections')({
  component: Collections,
})
const blank = (): CollectionDefinition => ({
  name: '',
  label: '',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})
function newField(fields: ReadonlyArray<MetadataField>): MetadataField {
  let n = fields.length + 1
  while (fields.some((f) => f.name === `field_${n}`)) n++
  return {
    name: `field_${n}`,
    label: 'New field',
    type: 'text',
    required: false,
  }
}
function Collections() {
  const auth = useCmsAuth()
  const fieldKeys = useRef(new WeakMap<MetadataField, number>())
  const nextFieldKey = useRef(0)
  function fieldKey(field: MetadataField) {
    if (!fieldKeys.current.has(field))
      fieldKeys.current.set(field, nextFieldKey.current++)
    return fieldKeys.current.get(field)!
  }
  const [registry, setRegistry] = useState<SchemaRegistry | null>(null)
  const [selected, setSelected] = useState<SchemaEntry | null>(null)
  const [definition, setDefinition] = useState<CollectionDefinition | null>(
    null,
  )
  const [preview, setPreview] = useState<SchemaPreview | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [invalidDefaults, setInvalidDefaults] = useState<
    Record<number, boolean>
  >({})
  async function load() {
    setRegistry(
      (await callOp({
        data: { name: 'baseListSchemas', input: {} },
      })) as unknown as SchemaRegistry,
    )
  }
  useEffect(() => {
    if (auth.isAdmin) void load().catch((e) => setError(e.message))
  }, [auth.isAdmin])
  if (!auth.isAdmin)
    return (
      <BaseLayout>
        <h1>Collections</h1>
        <p>Only an administrator can manage collection schemas.</p>
      </BaseLayout>
    )
  function choose(entry: SchemaEntry | null) {
    setInvalidDefaults({})
    setSelected(entry)
    setDefinition(
      entry
        ? structuredClone(entry.draft?.definition ?? entry.definition)
        : blank(),
    )
    setPreview(null)
    setDirty(!entry)
    setError('')
    setNotice('')
  }
  function change(next: CollectionDefinition) {
    setDefinition(next)
    setDirty(true)
    setPreview(null)
    setNotice('')
  }
  async function work(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update this schema.')
    } finally {
      setBusy(false)
    }
  }
  async function validate() {
    if (Object.values(invalidDefaults).some(Boolean))
      throw new Error('Fix invalid default JSON before saving.')
    let entry = selected
    if (dirty) {
      entry = (await callOp({
        data: {
          name: 'baseSaveSchemaDraft',
          input: {
            definition,
            expectedVersion: selected?.version ?? 0,
            expectedDraftVersion: selected?.draftVersion ?? 0,
          },
        },
      })) as unknown as SchemaEntry
      setSelected(entry)
      setDirty(false)
      await load()
    }
    if (!entry?.draft)
      throw new Error('Save a schema change before validating.')
    setPreview(
      (await callOp({
        data: {
          name: 'baseValidateSchemaDraft',
          input: {
            name: entry.name,
            draftVersion: entry.draft.version,
          },
        },
      })) as unknown as SchemaPreview,
    )
  }
  return (
    <BaseLayout>
      <p className="muted">DATABASE STRUCTURE</p>
      <h1>Collections</h1>
      <p>
        Create collections and evolve their fields. Published schemas take
        effect immediately and survive restarts.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!registry ? (
        <p>Loading schemas…</p>
      ) : (
        <>
          <div className="schema-layout">
            <section className="card" aria-label="Collection schemas">
              <button disabled={busy} onClick={() => choose(null)}>
                New collection
              </button>
              <ul className="schema-list">
                {registry.entries.map((entry) => (
                  <li key={entry.name}>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => choose(entry)}
                    >
                      {entry.definition?.label ??
                        entry.draft?.definition.label ??
                        entry.name}
                      {entry.protected
                        ? ' · protected'
                        : entry.draft
                          ? ' · draft'
                          : ` · v${entry.version}`}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {definition && (
              <section className="card" aria-label="Schema editor">
                <h2>
                  {selected?.definition
                    ? `Edit ${selected.definition.label}`
                    : 'New collection'}
                </h2>
                {selected?.protected ? (
                  <p>
                    This internal schema is protected because Base relies on its
                    structure.
                  </p>
                ) : (
                  <p>
                    Field additions and label changes are supported. Removing
                    fields or changing their types needs a migration plan.
                  </p>
                )}
                <fieldset
                  disabled={busy || !!selected?.protected}
                  className="schema-form"
                >
                  <div className="grid">
                    <label>
                      Collection name
                      <input
                        value={definition.name}
                        disabled={!!selected}
                        placeholder="customers"
                        onChange={(e) =>
                          change({ ...definition, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Collection label
                      <input
                        value={definition.label}
                        placeholder="Customers"
                        onChange={(e) =>
                          change({ ...definition, label: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <p className="muted">
                    The collection name is its permanent identifier. The title
                    field is <code>{definition.titleField}</code>.
                  </p>
                  {definition.fields
                    .filter((f) => f.name !== 'published')
                    .map((field, i) => {
                      const key = fieldKey(field)
                      const existing =
                        selected?.definition?.fields.some(
                          (f) => f.name === field.name,
                        ) ?? false
                      return (
                        <FieldEditor
                          key={key}
                          field={field}
                          onValidity={(invalid) =>
                            setInvalidDefaults((previous) =>
                              previous[key] === invalid
                                ? previous
                                : { ...previous, [key]: invalid },
                            )
                          }
                          index={i}
                          existing={existing}
                          previous={selected?.definition?.fields.find(
                            (f) => f.name === field.name,
                          )}
                          title={field.name === definition.titleField}
                          targets={registry.entries
                            .filter((e) => e.definition && !e.protected)
                            .map((e) => e.name)}
                          onChange={(next) => {
                            fieldKeys.current.set(next, key)
                            change({
                              ...definition,
                              fields: definition.fields.map((f) =>
                                f === field ? next : f,
                              ),
                            })
                          }}
                          onRemove={() => {
                            setInvalidDefaults((previous) => {
                              const next = { ...previous }
                              delete next[key]
                              return next
                            })
                            change({
                              ...definition,
                              fields: definition.fields.filter(
                                (f) => f !== field,
                              ),
                            })
                          }}
                        />
                      )
                    })}
                  <button
                    className="secondary"
                    disabled={
                      definition.fields.filter((f) => f.name !== 'published')
                        .length >= 99
                    }
                    onClick={() =>
                      change({
                        ...definition,
                        fields: [
                          ...definition.fields,
                          newField(definition.fields),
                        ],
                      })
                    }
                  >
                    Add field
                  </button>
                  <p>
                    <button
                      disabled={
                        (!dirty && !selected?.draft) ||
                        Object.values(invalidDefaults).some(Boolean)
                      }
                      onClick={() => void work(validate)}
                    >
                      {dirty ? 'Save draft & validate' : 'Validate draft'}
                    </button>
                  </p>
                </fieldset>
                {selected?.draft && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void work(async () => {
                        await callOp({
                          data: {
                            name: 'baseDiscardSchemaDraft',
                            input: {
                              name: selected.name,
                              draftVersion: selected.draft!.version,
                            },
                          },
                        })
                        await load()
                        setDefinition(
                          selected.definition
                            ? structuredClone(selected.definition)
                            : null,
                        )
                        setSelected({ ...selected, draft: null })
                        setDirty(false)
                        setPreview(null)
                        setNotice('Draft discarded.')
                      })
                    }
                  >
                    Discard draft
                  </button>
                )}
                {preview && (
                  <section
                    className="schema-preview"
                    aria-label="Schema change preview"
                  >
                    <h3>Review schema changes</h3>
                    <p>
                      {preview.documents} records and {preview.pending} pending
                      changes checked.
                    </p>
                    <ul>
                      {preview.changes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    {preview.errors.length > 0 ? (
                      <ul role="alert" className="error">
                        {preview.errors.map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>
                        Validation passed. Existing records keep their values;
                        added fields use their configured defaults.
                      </p>
                    )}
                    <button
                      disabled={busy || !preview.canPublish || dirty}
                      onClick={() =>
                        void work(async () => {
                          await callOp({
                            data: {
                              name: 'basePublishSchemaDraft',
                              input: {
                                name: preview.name,
                                draftVersion: preview.draftVersion,
                              },
                            },
                          })
                          // A reload loads the published descriptors into every generic form
                          // and viewer; the application binary is unchanged.
                          window.location.assign('/collections')
                        })
                      }
                    >
                      Publish schema
                    </button>
                  </section>
                )}
                {selected?.history.length ? (
                  <details>
                    <summary>Published schema history</summary>
                    <ul>
                      {selected.history.map((h) => (
                        <li key={h.version}>
                          Version {h.version} ·{' '}
                          {new Date(h.at).toLocaleString()} · {h.actor}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>
            )}
          </div>
        </>
      )}
    </BaseLayout>
  )
}
function FieldEditor({
  field,
  index,
  existing,
  previous,
  depth = 1,
  prefix = '',
  title,
  targets,
  onValidity,
  onChange,
  onRemove,
}: {
  field: MetadataField
  index: number
  existing: boolean
  previous?: MetadataField
  depth?: number
  prefix?: string
  title: boolean
  targets: Array<string>
  onValidity: (invalid: boolean) => void
  onChange: (field: MetadataField) => void
  onRemove: () => void
}) {
  const childKeys = useRef(new WeakMap<MetadataField, number>())
  const nextChildKey = useRef(0)
  const [invalidChildren, setInvalidChildren] = useState<
    Record<number, boolean>
  >({})
  useEffect(() => setInvalidChildren({}), [field.type])
  function childKey(child: MetadataField) {
    if (!childKeys.current.has(child))
      childKeys.current.set(child, nextChildKey.current++)
    return childKeys.current.get(child)!
  }
  const path = prefix ? `${prefix}.${field.name}` : field.name
  const [defaultText, setDefaultText] = useState(
    field.defaultValue === undefined ? '' : JSON.stringify(field.defaultValue),
  )
  const [defaultError, setDefaultError] = useState('')
  useEffect(() => {
    setDefaultText(
      field.defaultValue === undefined
        ? ''
        : JSON.stringify(field.defaultValue),
    )
    setDefaultError('')
  }, [field.defaultValue, field.type])
  useEffect(() => {
    onValidity(!!defaultError || Object.values(invalidChildren).some(Boolean))
  }, [defaultError, invalidChildren, onValidity])
  return (
    <fieldset
      className="schema-field"
      aria-label={
        prefix ? `${prefix} field ${index + 1}` : `Field ${index + 1}`
      }
    >
      <legend>{existing ? field.name : `Field ${index + 1}`}</legend>
      <div className="grid">
        <label>
          Field name
          <input
            value={field.name}
            disabled={existing || title}
            onChange={(e) => onChange({ ...field, name: e.target.value })}
          />
        </label>
        <label>
          Field label
          <input
            value={field.label}
            onChange={(e) => onChange({ ...field, label: e.target.value })}
          />
        </label>
        <label>
          Field type
          <select
            value={field.type}
            disabled={existing || title}
            onChange={(e) =>
              onChange({
                name: field.name,
                label: field.label,
                type: e.target.value as MetadataField['type'],
                required: false,
                ...(['group', 'array'].includes(e.target.value)
                  ? { fields: [] }
                  : {}),
              })
            }
          >
            {!fieldTypes.includes(
              field.type as (typeof fieldTypes)[number],
            ) && <option value={field.type}>{field.type}</option>}
            {fieldTypes.map((type) => (
              <option key={type} value={type}>
                {type === 'group'
                  ? 'Object'
                  : type === 'array'
                    ? 'Array of objects'
                    : type}
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          <input
            type="checkbox"
            checked={!!field.required}
            disabled={existing || title}
            onChange={(e) => onChange({ ...field, required: e.target.checked })}
          />
          Required
        </label>
      </div>
      {(field.type === 'group' || field.type === 'array') && (
        <section className="nested-fields" aria-label={`${path} fields`}>
          <h3>
            {field.type === 'array'
              ? 'Fields in each array item'
              : 'Object fields'}
          </h3>
          <p className="muted">
            {field.type === 'array'
              ? 'Each item is an object with these fields. Items keep their order.'
              : 'These fields are stored together as one object.'}
          </p>
          {(field.fields ?? []).map((child, childIndex) => {
            const key = childKey(child)
            const old = previous?.fields?.find((f) => f.name === child.name)
            return (
              <FieldEditor
                key={key}
                field={child}
                index={childIndex}
                existing={!!old}
                previous={old}
                depth={depth + 1}
                prefix={path}
                title={false}
                targets={targets}
                onValidity={(invalid) =>
                  setInvalidChildren((state) =>
                    state[key] === invalid
                      ? state
                      : { ...state, [key]: invalid },
                  )
                }
                onChange={(next) => {
                  childKeys.current.set(next, key)
                  onChange({
                    ...field,
                    fields: field.fields!.map((f) => (f === child ? next : f)),
                  })
                }}
                onRemove={() => {
                  setInvalidChildren((state) => {
                    const next = { ...state }
                    delete next[key]
                    return next
                  })
                  onChange({
                    ...field,
                    fields: field.fields!.filter((f) => f !== child),
                  })
                }}
              />
            )
          })}
          <button
            className="secondary"
            disabled={
              depth >= DATA_FIELD_MAX_DEPTH ||
              (field.fields?.length ?? 0) >= 100
            }
            onClick={() =>
              onChange({
                ...field,
                fields: [...(field.fields ?? []), newField(field.fields ?? [])],
              })
            }
          >
            Add nested field
          </button>
          {depth >= DATA_FIELD_MAX_DEPTH && (
            <p className="muted">Maximum nesting depth reached.</p>
          )}
        </section>
      )}
      {!existing && !title && (
        <>
          {['select', 'multiselect'].includes(field.type) && (
            <label>
              Choices (one per line)
              <textarea
                value={
                  (field.options as Array<string> | undefined)?.join('\n') ?? ''
                }
                onChange={(e) =>
                  onChange({ ...field, options: e.target.value.split('\n') })
                }
              />
            </label>
          )}
          {field.type === 'array' && (
            <div className="grid">
              <label>
                Minimum items
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={field.min ?? ''}
                  onChange={(e) => {
                    const { min: _min, ...rest } = field
                    onChange(
                      e.target.value === ''
                        ? rest
                        : { ...rest, min: Number(e.target.value) },
                    )
                  }}
                />
              </label>
              <label>
                Maximum items
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={field.max ?? ''}
                  onChange={(e) => {
                    const { max: _max, ...rest } = field
                    onChange(
                      e.target.value === ''
                        ? rest
                        : { ...rest, max: Number(e.target.value) },
                    )
                  }}
                />
              </label>
            </div>
          )}
          {field.type === 'relation' && (
            <div className="row">
              <label>
                Related collection
                <select
                  value={field.collection ?? ''}
                  onChange={(e) =>
                    onChange({ ...field, collection: e.target.value })
                  }
                >
                  <option value="">Choose a collection</option>
                  {targets.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!field.many}
                  onChange={(e) =>
                    onChange({ ...field, many: e.target.checked })
                  }
                />{' '}
                Multiple records
              </label>
            </div>
          )}
          <label>
            Default value (JSON)
            <input
              placeholder={'e.g. "" or 0 or false'}
              value={defaultText}
              onChange={(e) => {
                const text = e.target.value
                setDefaultText(text)
                try {
                  const { defaultValue: _default, ...rest } = field
                  onChange(
                    text.trim()
                      ? { ...rest, defaultValue: JSON.parse(text) }
                      : rest,
                  )
                  setDefaultError('')
                } catch {
                  setDefaultError(
                    'Enter valid JSON, including quotes around text.',
                  )
                }
              }}
            />
          </label>
          {defaultError && (
            <p role="alert" className="error">
              {defaultError}
            </p>
          )}
          <p className="muted">
            Defaults fill existing records during publication. Required fields
            in a new array item can be filled when you add the item.
          </p>
          <button className="secondary" onClick={onRemove}>
            Remove draft field
          </button>
        </>
      )}
      {existing && (
        <p className="muted">
          Published field names, types, and constraints are fixed. You can edit
          labels and add nested fields.
        </p>
      )}
    </fieldset>
  )
}
