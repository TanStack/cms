/**
 * The schema-driven document form: TanStack Form state for one collection's
 * fields, rendered with `FieldInput` (or a renderer per field type), and
 * submitted as a patch against the stored document.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useStore } from '@tanstack/react-form'
import {
  canReadField,
  canWriteField,
  docPatch,
  emptyDoc,
  isFieldVisible,
  schemaIssues,
} from '@tanstack/cms-core'
import { requireCollection } from '../../lib/collection'
import { fieldErrorsFromIssues } from '../../lib/editor-errors'
import { FieldInput } from './field-input'
import type {
  FieldAccessContext,
  FieldInputComponentProps,
} from './field-input'
import type { RelationSearch } from './relation-picker'
import type { CmsRenderers } from '../../lib/renderers'
import type { ComponentType, ReactNode } from 'react'
import type {
  Collection,
  Doc,
  Field,
  FieldType,
  JsonValue,
} from '@tanstack/cms-core'

/** A top-level field renderer. It receives the same props as `FieldInput`. */
export type DocFormFieldRenderer = ComponentType<FieldInputComponentProps>

/** Field renderers keyed by field type (`text`, `markdown`, a custom type). */
export type DocFormFieldRenderers = Partial<
  Record<FieldType, DocFormFieldRenderer>
>

/** What `onSubmit` receives besides the patch. */
export interface DocFormSubmitContext<TMeta = unknown> {
  /** The whole document as submitted. */
  doc: Doc
  /** The document the patch was computed against. */
  baseline: Doc
  /** The argument given to `submit(meta)`; `undefined` for a form submit. */
  meta: TMeta | undefined
}

/** What a `fieldValidators` entry receives. */
export interface DocFormFieldValidatorArgs {
  value: JsonValue | undefined
  /** The whole document being validated. */
  doc: Doc
  field: Field
  /**
   * The schema check's message for this field, or `undefined` when it passes
   * or `validate` is `false`.
   */
  schemaError: string | undefined
}

/** Returns the field's message, or nothing when the value is fine. */
export type DocFormFieldValidator = (
  args: DocFormFieldValidatorArgs,
) => string | null | undefined

/** The validators `useDocForm` gives a top-level field's `form.Field`. */
export interface DocFormFieldValidators {
  /** TanStack Form also runs `onBlur` validators on submit. */
  onBlur: (props: { value: unknown }) => string | undefined
}

export interface UseDocFormOptions<TMeta = unknown> {
  /** The collection's name, as for every primitive. */
  collection: string
  /**
   * The document being edited, when the parent owns it. The form adopts any
   * `value` that differs from its own values. Pair it with `onChange`.
   */
  value?: Doc
  /** The initial document when the form owns it. */
  defaultValue?: Doc
  /**
   * The stored document that the patch and `dirty` compare against. Defaults
   * to the initial document, and then to each successfully submitted one.
   */
  baseline?: Doc
  /** Called with the whole document after every change. */
  onChange?: (doc: Doc) => void
  /**
   * The app's renderers module (`defineRenderers({ inputs, fieldTypes })`),
   * passed to every `FieldInput`. Without it, `FieldInput` uses the module
   * bound through `createRoutes(definition, { renderers })`.
   */
  renderers?: CmsRenderers
  /**
   * Check each field against the collection schema on blur and on submit,
   * with the rules the server applies (`schemaIssues` from core). A submit
   * that fails them doesn't call `onSubmit`. `false` turns the schema checks
   * off; `fieldValidators` still run. Default `true`.
   */
  validate?: boolean
  /**
   * Checks by top-level field name, run instead of the schema check, whose
   * message they receive as `schemaError`. `false` turns a field's checks off.
   */
  fieldValidators?: Readonly<Record<string, DocFormFieldValidator | false>>
  /**
   * Receives the changed top-level fields. A throw or rejection marks the
   * submit failed and keeps the baseline; otherwise the submitted document
   * becomes the baseline, unless the `baseline` prop is set.
   */
  onSubmit: (
    patch: Doc,
    context: DocFormSubmitContext<TMeta>,
  ) => unknown | Promise<unknown>
}

/**
 * Form values are typed as plain records: TanStack Form's deep field-name
 * types don't terminate on the recursive `JsonValue`.
 */
type DocFormValues = Record<string, unknown>

function useDocTanStackForm(
  defaultValues: Doc,
  onSubmit: (doc: Doc) => Promise<void>,
) {
  return useForm({
    defaultValues: defaultValues as DocFormValues,
    onSubmit: ({ value }) => onSubmit(value as Doc),
  })
}

/** The TanStack Form instance behind a document form. */
export type DocFormInstance = ReturnType<typeof useDocTanStackForm>

export interface DocFormApi<TMeta = unknown> {
  /** The TanStack Form instance, for `form.Field`, `form.Subscribe`, and so on. */
  form: DocFormInstance
  /** The resolved collection definition. */
  collection: Collection
  /** The `renderers` option, for `DocForm` to pass to `FieldInput`. */
  renderers: CmsRenderers | undefined
  values: Doc
  baseline: Doc
  /** The top-level fields whose values differ from the baseline. */
  patch: Doc
  dirty: boolean
  submitting: boolean
  /** What the last failed submit threw, or `null`. */
  error: unknown
  /** The fields' validation messages, by top-level field name. */
  fieldErrors: Record<string, string>
  /**
   * Validates the fields, then calls `onSubmit` with the patch. Resolves
   * `true` when it succeeded, and `false` when validation or `onSubmit`
   * failed.
   */
  submit: (meta?: TMeta) => Promise<boolean>
  /**
   * The `validators` for a top-level field's `form.Field`, or `undefined`
   * when it has none. `DocForm` attaches them; pass them yourself when you
   * render `api.form.Field`.
   */
  validatorsFor: (name: string) => DocFormFieldValidators | undefined
  /** Back to the baseline, or to `doc`, which also becomes the baseline. */
  reset: (doc?: Doc) => void
  setValue: (name: string, value: JsonValue) => void
}

export { docPatch }

const isEmpty = (doc: Doc) => Object.keys(doc).length === 0

/**
 * The headless half of `DocForm`: TanStack Form state for one collection's
 * document, with the patch, dirty state, and submit. Render it with
 * `<DocForm form={api} />`, or read `api.form` directly.
 */
export function useDocForm<TMeta = unknown>(
  options: UseDocFormOptions<TMeta>,
): DocFormApi<TMeta> {
  const collection = requireCollection(options.collection)
  const normalize = (doc: Doc | undefined): Doc => ({
    ...emptyDoc(collection),
    ...doc,
  })

  const optionsRef = useRef(options)
  optionsRef.current = options
  const metaRef = useRef<TMeta | undefined>(undefined)

  const [initial] = useState(() =>
    normalize(options.value ?? options.defaultValue ?? options.baseline),
  )
  const [ownBaseline, setOwnBaseline] = useState(() =>
    options.baseline ? normalize(options.baseline) : initial,
  )
  const baselineProp = options.baseline
  const baseline = useMemo(
    () => (baselineProp ? normalize(baselineProp) : ownBaseline),
    [baselineProp, ownBaseline, collection],
  )
  const baselineRef = useRef(baseline)
  baselineRef.current = baseline

  const [error, setError] = useState<unknown>(null)

  const form = useDocTanStackForm(initial, async (doc) => {
    const base = baselineRef.current
    await optionsRef.current.onSubmit(docPatch(base, doc), {
      doc,
      baseline: base,
      meta: metaRef.current,
    })
    if (!optionsRef.current.baseline) setOwnBaseline(doc)
  })

  // Every change to the values reaches `onChange`, including changes made
  // through `api.form`; adopting the parent's `value` doesn't echo back.
  const adopting = useRef(false)
  const lastValues = useRef(form.state.values)
  useEffect(() => {
    const subscription = form.store.subscribe(() => {
      const values = form.state.values
      if (values === lastValues.current) return
      lastValues.current = values
      if (!adopting.current) optionsRef.current.onChange?.(values as Doc)
    })
    return () => subscription.unsubscribe()
  }, [form])

  const value = options.value
  useEffect(() => {
    if (value === undefined) return
    const next = normalize(value)
    if (isEmpty(docPatch(form.state.values as Doc, next))) return
    adopting.current = true
    try {
      form.reset(next, { keepDefaultValues: true })
    } finally {
      adopting.current = false
    }
  }, [form, value])

  const values = useStore(form.store, (s) => s.values) as Doc
  const submitting = useStore(form.store, (s) => s.isSubmitting)
  const fieldMeta = useStore(form.store, (s) => s.fieldMeta)
  const patch = useMemo(() => docPatch(baseline, values), [baseline, values])
  const fieldErrors = useMemo(() => {
    const out: Record<string, string> = {}
    for (const [name, meta] of Object.entries(fieldMeta)) {
      const message = firstError(meta?.errors ?? [])
      if (message) out[name] = message
    }
    return out
  }, [fieldMeta])

  // Every field's validator checks the same values on submit: parse once.
  const checked = useRef<{
    values: unknown
    collection: Collection
    errors: Record<string, string>
  } | null>(null)
  const schemaErrors = (doc: Doc) => {
    const last = checked.current
    if (last && last.values === doc && last.collection === collection) {
      return last.errors
    }
    const errors = fieldErrorsFromIssues(schemaIssues(collection, doc))
    checked.current = { values: doc, collection, errors }
    return errors
  }

  const validatorsFor = (name: string): DocFormFieldValidators | undefined => {
    const { validate = true, fieldValidators } = optionsRef.current
    const custom = fieldValidators?.[name]
    const field = collection.fields.find((f) => f.name === name)
    if (!field || custom === false || (!validate && !custom)) return undefined
    return {
      onBlur: ({ value }) => {
        const doc = form.state.values as Doc
        const schemaError = validate ? schemaErrors(doc)[name] : undefined
        if (!custom) return schemaError
        return (
          custom({
            value: value as JsonValue | undefined,
            doc,
            field,
            schemaError,
          }) || undefined
        )
      },
    }
  }

  return {
    form,
    collection,
    renderers: options.renderers,
    values,
    baseline,
    patch,
    dirty: !isEmpty(patch),
    submitting,
    error,
    fieldErrors,
    validatorsFor,
    submit: async (meta) => {
      metaRef.current = meta
      setError(null)
      try {
        // Re-check first: a value set without a blur may have fixed (or
        // broken) a field, and a form already marked invalid would skip its
        // first submit's validation.
        await form.validateAllFields('blur')
        await form.handleSubmit()
        return form.state.isSubmitSuccessful
      } catch (e) {
        setError(e)
        return false
      } finally {
        metaRef.current = undefined
      }
    },
    reset: (doc) => {
      if (doc) {
        const next = normalize(doc)
        if (!optionsRef.current.baseline) setOwnBaseline(next)
        form.reset(next, { keepDefaultValues: true })
      } else {
        form.reset(baselineRef.current, { keepDefaultValues: true })
      }
    },
    setValue: (name, next) => form.setFieldValue(name, next),
  }
}

/** The values a `DocForm` hands to its `children` render function. */
export type DocFormState<TMeta = unknown> = Pick<
  DocFormApi<TMeta>,
  | 'values'
  | 'patch'
  | 'dirty'
  | 'submitting'
  | 'error'
  | 'fieldErrors'
  | 'submit'
  | 'reset'
  | 'setValue'
>

interface DocFormViewProps<TMeta> {
  /**
   * Per-form renderers keyed by field type, built-in types included. They
   * replace `FieldInput` for that type; every other field renders with
   * `FieldInput`, which resolves `renderers`.
   */
  fieldRenderers?: DocFormFieldRenderers
  /** Overrides the `renderers` given to `useDocForm`. */
  renderers?: CmsRenderers
  /**
   * Field-level access: fields the session can't read are hidden, and fields
   * it can't write are read-only. Without it every field is editable.
   */
  access?: FieldAccessContext
  /** Render every field read-only. */
  disabled?: boolean
  /** Messages per field name (for example a save's `fieldErrors`). */
  errors?: Readonly<Record<string, string>>
  /** Field names to mark as changed (`FieldInput`'s `changed` ring). */
  changedFields?: ReadonlyArray<string>
  /** Related documents for relation titles, by collection then id. */
  store?: Record<string, Record<string, Doc>>
  /** Search backend for relation fields. Default: `listDocumentSummaries`. */
  relationSearch?: RelationSearch
  id?: string
  className?: string
  'aria-label'?: string
  /** Rendered after the fields, typically the submit buttons. */
  children?: ReactNode | ((state: DocFormState<TMeta>) => ReactNode)
}

export type DocFormProps<TMeta = unknown> = DocFormViewProps<TMeta> &
  ({ form: DocFormApi<TMeta> } | (UseDocFormOptions<TMeta> & { form?: never }))

/**
 * A `<form>` with a control for each field of the collection, in schema
 * order, skipping fields hidden by `showWhen` or by field read access.
 *
 * Pass `collection`, `onSubmit`, and `value`/`onChange` or `defaultValue`, or
 * pass `form` from `useDocForm` to keep the form's state in the parent.
 */
export function DocForm<TMeta = unknown>(props: DocFormProps<TMeta>) {
  if (props.form) return <DocFormView {...props} api={props.form} />
  return (
    <OwnedDocForm
      {...(props as DocFormProps<TMeta> & UseDocFormOptions<TMeta>)}
    />
  )
}

function OwnedDocForm<TMeta>(
  props: DocFormViewProps<TMeta> & UseDocFormOptions<TMeta>,
) {
  const api = useDocForm<TMeta>(props)
  return <DocFormView {...props} api={api} />
}

function rendererFor(
  field: Field,
  renderers: DocFormFieldRenderers | undefined,
): DocFormFieldRenderer {
  const type = field.type as string
  if (renderers && Object.hasOwn(renderers, type)) {
    return renderers[type] ?? FieldInput
  }
  return FieldInput
}

function DocFormView<TMeta>({
  api,
  fieldRenderers,
  access,
  disabled,
  errors,
  changedFields,
  store,
  relationSearch,
  renderers,
  id,
  className,
  'aria-label': ariaLabel,
  children,
}: DocFormViewProps<TMeta> & { api: DocFormApi<TMeta> }) {
  const { form, collection, values } = api
  const accessDoc = access ? (access.doc ?? values) : null
  const fields = collection.fields
    .filter((f) => !access || canReadField(f, access.session, accessDoc))
    .filter((f) => isFieldVisible(f, values))
  const state: DocFormState<TMeta> = {
    values,
    patch: api.patch,
    dirty: api.dirty,
    submitting: api.submitting,
    error: api.error,
    fieldErrors: api.fieldErrors,
    submit: api.submit,
    reset: api.reset,
    setValue: api.setValue,
  }
  return (
    <form
      id={id}
      aria-label={ariaLabel ?? collection.label}
      className={className}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        void api.submit()
      }}
    >
      <fieldset
        disabled={disabled}
        className="m-0 min-w-0 space-y-5 border-0 p-0"
      >
        {fields.map((f) => {
          const Renderer = rendererFor(f, fieldRenderers)
          const writable =
            !access || canWriteField(f, access.session, accessDoc)
          return (
            <form.Field
              key={f.name}
              name={f.name}
              // A field the user can't change can't fix its own error.
              validators={
                writable && !disabled ? api.validatorsFor(f.name) : undefined
              }
            >
              {(field) => (
                <div
                  data-doc-form-field={f.name}
                  // Moving between the inputs of one array or group isn't
                  // leaving the field.
                  onBlur={(e) => {
                    const next = e.relatedTarget as Node | null
                    if (!e.currentTarget.contains(next)) field.handleBlur()
                  }}
                >
                  <Renderer
                    field={f}
                    value={(field.state.value as JsonValue | undefined) ?? null}
                    store={store}
                    changed={changedFields?.includes(f.name) ?? false}
                    disabled={!writable}
                    access={access}
                    error={
                      errors?.[f.name] ?? firstError(field.state.meta.errors)
                    }
                    relationSearch={relationSearch}
                    renderers={renderers ?? api.renderers}
                    onChange={(v) => field.handleChange(v)}
                  />
                </div>
              )}
            </form.Field>
          )
        })}
      </fieldset>
      {typeof children === 'function' ? children(state) : children}
    </form>
  )
}

function firstError(errors: ReadonlyArray<unknown>): string | undefined {
  const first = errors.find((e) => e != null && e !== '')
  if (first === undefined) return undefined
  if (typeof first === 'string') return first
  if (first && typeof first === 'object' && 'message' in first) {
    return String((first as { message: unknown }).message)
  }
  return String(first)
}
