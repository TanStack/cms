// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineCms, defineFieldType } from '@tanstack/cms-core'
import { DocForm, docPatch, useDocForm } from '../src/primitives'
import { sessionFor } from './render'
import type { Collection, Doc, FieldInputProps } from '@tanstack/cms-core'
import type {
  CmsRenderers,
  DocFormFieldRenderer,
  FieldInputComponentProps,
} from '../src/primitives'

const link: Collection = {
  name: 'link',
  label: 'Links',
  titleField: 'label',
  fields: [
    { name: 'label', label: 'Label', type: 'text', required: true },
    {
      name: 'linkType',
      label: 'Link type',
      type: 'select',
      options: ['internal', 'external'],
    },
    {
      name: 'externalUrl',
      label: 'External URL',
      type: 'url',
      showWhen: { field: 'linkType', equals: 'external' },
    },
    { name: 'clicks', label: 'Clicks', type: 'number' },
    {
      name: 'notes',
      label: 'Notes',
      type: 'text',
      max: 20,
      access: { read: ['editor', 'admin'], write: ['admin'] },
    },
  ],
}

beforeEach(() => {
  defineCms({ collections: [link], blockTypes: [] })
})

afterEach(cleanup)

const stored: Doc = {
  label: 'Docs',
  linkType: 'internal',
  externalUrl: '',
  clicks: 3,
  notes: 'n',
  _revision: 2,
}

const labelInput = () => screen.getByLabelText('Label*') as HTMLInputElement

const fieldNames = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-doc-form-field]')].map((el) =>
    el.getAttribute('data-doc-form-field'),
  )

describe('docPatch', () => {
  it('keeps the top-level fields whose JSON differs', () => {
    expect(
      docPatch(
        { a: 1, b: { c: [1] }, d: 'x', e: 'gone' },
        { a: 1, b: { c: [1, 2] }, d: 'y', f: true },
      ),
    ).toEqual({ b: { c: [1, 2] }, d: 'y', e: null, f: true })
    expect(docPatch({ a: null }, {})).toEqual({})
  })
})

describe('DocForm', () => {
  it('renders the collection by name, in schema order, honouring showWhen and field access', () => {
    const { container } = render(
      <DocForm collection="link" defaultValue={stored} onSubmit={() => {}} />,
    )
    expect(fieldNames(container)).toEqual([
      'label',
      'linkType',
      'clicks',
      'notes',
    ])

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'external' },
    })
    expect(fieldNames(container)).toEqual([
      'label',
      'linkType',
      'externalUrl',
      'clicks',
      'notes',
    ])
    cleanup()
    const editor = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        access={{ session: sessionFor('editor'), doc: stored }}
        onSubmit={() => {}}
      />,
    )
    expect(fieldNames(editor.container)).toContain('notes')
    const notes = editor.container.querySelector(
      '[data-doc-form-field="notes"] fieldset',
    ) as HTMLFieldSetElement
    expect(notes.disabled).toBe(true)
    cleanup()
    const author = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        access={{ session: sessionFor('author'), doc: stored }}
        onSubmit={() => {}}
      />,
    )
    expect(fieldNames(author.container)).not.toContain('notes')
  })

  it('throws for an unknown collection name, like the other primitives', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      render(<DocForm collection="nope" onSubmit={() => {}} />),
    ).toThrow('Unknown collection: "nope"')
  })

  it('submits only the changed fields, then treats the submitted doc as the baseline', async () => {
    const onSubmit = vi.fn()
    const onChange = vi.fn()
    render(
      <DocForm
        collection="link"
        defaultValue={stored}
        onChange={onChange}
        onSubmit={onSubmit}
      >
        {({ dirty, patch }) => (
          <>
            <output data-testid="dirty">{String(dirty)}</output>
            <output data-testid="patch">{JSON.stringify(patch)}</output>
            <button type="submit">Save</button>
          </>
        )}
      </DocForm>,
    )
    expect(screen.getByTestId('dirty').textContent).toBe('false')

    fireEvent.change(labelInput(), { target: { value: 'Guides' } })
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ label: 'Guides', clicks: 3, _revision: 2 }),
    )
    expect(screen.getByTestId('dirty').textContent).toBe('true')
    expect(screen.getByTestId('patch').textContent).toBe('{"label":"Guides"}')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    const [patch, context] = onSubmit.mock.calls[0]!
    expect(patch).toEqual({ label: 'Guides' })
    expect(context.doc).toMatchObject({ label: 'Guides', _revision: 2 })
    expect(context.baseline).toMatchObject({ label: 'Docs' })
    expect(context.meta).toBeUndefined()
    expect(screen.getByTestId('dirty').textContent).toBe('false')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSubmit.mock.calls[1]![0]).toEqual({})
  })

  it('keeps the baseline and reports the error when onSubmit throws', async () => {
    const failure = new Error('CONFLICT')
    render(
      <DocForm
        collection="link"
        defaultValue={stored}
        onSubmit={() => Promise.reject(failure)}
      >
        {({ dirty, error }) => (
          <>
            <output data-testid="dirty">{String(dirty)}</output>
            <output data-testid="error">
              {error instanceof Error ? error.message : ''}
            </output>
            <button type="submit">Save</button>
          </>
        )}
      </DocForm>,
    )
    fireEvent.change(labelInput(), { target: { value: 'Guides' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(screen.getByTestId('error').textContent).toBe('CONFLICT')
    expect(screen.getByTestId('dirty').textContent).toBe('true')
  })

  it('is controlled by value/onChange and adopts outside changes without echoing them', async () => {
    const changes: Array<Doc> = []
    const submitted: Array<Doc> = []
    let setOutside!: (doc: Doc) => void
    function Parent() {
      const [doc, setDoc] = useState<Doc>(stored)
      setOutside = setDoc
      return (
        <>
          <output data-testid="parent">{String(doc.label)}</output>
          <DocForm
            collection="link"
            value={doc}
            baseline={stored}
            onChange={(next) => {
              changes.push(next)
              setDoc(next)
            }}
            onSubmit={(patch) => {
              submitted.push(patch)
            }}
          >
            <button type="submit">Save</button>
          </DocForm>
        </>
      )
    }
    render(<Parent />)
    fireEvent.change(labelInput(), { target: { value: 'Guides' } })
    expect(screen.getByTestId('parent').textContent).toBe('Guides')
    expect(changes).toHaveLength(1)

    act(() => setOutside({ ...stored, label: 'From agent', clicks: 9 }))
    expect(labelInput().value).toBe('From agent')
    expect(changes).toHaveLength(1)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(submitted).toEqual([{ label: 'From agent', clicks: 9 }])
  })

  it('uses a renderer per field type and FieldInput for the rest', () => {
    const NumberStepper: DocFormFieldRenderer = ({
      field,
      value,
      onChange,
    }: FieldInputComponentProps) => (
      <button type="button" onClick={() => onChange(Number(value) + 1)}>
        {field.label}: {String(value)}
      </button>
    )
    const onChange = vi.fn()
    render(
      <DocForm
        collection="link"
        defaultValue={stored}
        fieldRenderers={{ number: NumberStepper }}
        onChange={onChange}
        onSubmit={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Clicks: 3' }))
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ clicks: 4 }),
    )
    expect(labelInput()).toBeTruthy()
  })

  it('shows field errors and changed rings passed as props', () => {
    const { container } = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        errors={{ label: 'Label is required.' }}
        changedFields={['clicks']}
        onSubmit={() => {}}
      />,
    )
    expect(
      container.querySelector('[data-field-error="label"]')?.textContent,
    ).toBe('Label is required.')
    const clicks = screen.getByLabelText('Clicks') as HTMLInputElement
    expect(clicks.className).toContain('border-indigo-400')
  })

  it('renders a parent-held useDocForm and passes submit(meta) through', async () => {
    const onSubmit = vi.fn()
    let submitResult: boolean | undefined
    function Editor() {
      const editor = useDocForm<{ publish: boolean }>({
        collection: 'link',
        defaultValue: stored,
        onSubmit,
      })
      return (
        <>
          <button
            type="button"
            disabled={!editor.dirty}
            onClick={() => {
              void editor.submit({ publish: true }).then((ok) => {
                submitResult = ok
              })
            }}
          >
            Publish
          </button>
          <button type="button" onClick={() => editor.reset()}>
            Revert
          </button>
          <DocForm form={editor} />
        </>
      )
    }
    render(<Editor />)
    const publish = screen.getByRole('button', {
      name: 'Publish',
    }) as HTMLButtonElement
    expect(publish.disabled).toBe(true)

    fireEvent.change(labelInput(), { target: { value: 'Reverted' } })
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
    expect(labelInput().value).toBe('Docs')
    expect(publish.disabled).toBe(true)

    fireEvent.change(labelInput(), { target: { value: 'Live' } })
    await act(async () => {
      fireEvent.click(publish)
    })
    expect(onSubmit).toHaveBeenCalledWith(
      { label: 'Live' },
      expect.objectContaining({ meta: { publish: true } }),
    )
    expect(submitResult).toBe(true)
  })
})

describe('DocForm validation', () => {
  const fieldError = (container: HTMLElement, name: string) =>
    container.querySelector(`[data-field-error="${name}"]`)?.textContent ?? null

  function SaveButton() {
    return <button type="submit">Save</button>
  }

  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

  it('checks a field against the schema on blur', () => {
    const { container } = render(
      <DocForm collection="link" defaultValue={stored} onSubmit={() => {}} />,
    )
    fireEvent.change(labelInput(), { target: { value: '' } })
    expect(fieldError(container, 'label')).toBeNull()
    fireEvent.focusOut(labelInput())
    expect(fieldError(container, 'label')).toBe('Label is required')

    fireEvent.change(labelInput(), { target: { value: 'Guides' } })
    fireEvent.focusOut(labelInput())
    expect(fieldError(container, 'label')).toBeNull()
  })

  it('blocks a failing submit, then submits once the field is fixed', async () => {
    const onSubmit = vi.fn()
    const { container } = render(
      <DocForm
        collection="link"
        defaultValue={{ ...stored, linkType: 'external' }}
        onSubmit={onSubmit}
      >
        {({ fieldErrors }) => (
          <>
            <output data-testid="errors">{JSON.stringify(fieldErrors)}</output>
            <SaveButton />
          </>
        )}
      </DocForm>,
    )
    const url = () => screen.getByLabelText('External URL')
    fireEvent.change(url(), { target: { value: 'not a url' } })
    await save()
    expect(onSubmit).not.toHaveBeenCalled()
    const message = 'Enter an http(s) URL or a path starting with /'
    expect(fieldError(container, 'externalUrl')).toBe(message)
    expect(screen.getByTestId('errors').textContent).toBe(
      JSON.stringify({ externalUrl: message }),
    )

    fireEvent.change(url(), { target: { value: 'https://example.com' } })
    await save()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      externalUrl: 'https://example.com',
    })
    expect(fieldError(container, 'externalUrl')).toBeNull()
  })

  it('keeps the control the user is in when its error appears', () => {
    const { container } = render(
      <DocForm collection="link" defaultValue={stored} onSubmit={() => {}} />,
    )
    const input = labelInput()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.focusOut(input)
    expect(fieldError(container, 'label')).toBe('Label is required')
    expect(labelInput()).toBe(input)
  })

  it('checks an array when focus leaves it, not when it moves between its inputs', () => {
    const menu: Collection = {
      name: 'menu',
      label: 'Menus',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        {
          name: 'items',
          label: 'Items',
          type: 'array',
          fields: [
            { name: 'name', label: 'Name', type: 'text', required: true },
            { name: 'href', label: 'Href', type: 'text' },
          ],
        },
      ],
    }
    defineCms({ collections: [link, menu], blockTypes: [] })
    const { container } = render(
      <DocForm
        collection="menu"
        defaultValue={{ title: 'Main', items: [{ name: '', href: '' }] }}
        onSubmit={() => {}}
      />,
    )
    const name = screen.getByLabelText('Name*')
    const href = screen.getByLabelText('Href')
    fireEvent.focusOut(name, { relatedTarget: href })
    expect(fieldError(container, 'items')).toBeNull()
    fireEvent.focusOut(href, { relatedTarget: screen.getByLabelText('Title') })
    expect(fieldError(container, 'items')).toBe('0.name: Name is required')
  })

  it('re-checks values set without a blur before it submits', async () => {
    const onSubmit = vi.fn()
    let submitted: Array<boolean> = []
    function Editor() {
      const editor = useDocForm({
        collection: 'link',
        defaultValue: stored,
        onSubmit,
      })
      return (
        <>
          <button type="button" onClick={() => editor.setValue('label', '')}>
            Clear
          </button>
          <button
            type="button"
            onClick={() => editor.setValue('label', 'Fixed')}
          >
            Fix
          </button>
          <button
            type="button"
            onClick={() => {
              void editor.submit().then((ok) => {
                submitted = [...submitted, ok]
              })
            }}
          >
            Submit
          </button>
          <DocForm form={editor} />
        </>
      )
    }
    render(<Editor />)
    const click = (name: string) =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
    await click('Clear')
    await click('Submit')
    await click('Fix')
    await click('Submit')
    expect(submitted).toEqual([false, true])
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]![0]).toEqual({ label: 'Fixed' })
  })

  it('skips fields hidden by showWhen and fields the session cannot write', async () => {
    const onSubmit = vi.fn()
    render(
      <DocForm
        collection="link"
        defaultValue={{
          ...stored,
          externalUrl: 'not a url',
          notes: 'far longer than twenty characters',
        }}
        access={{ session: sessionFor('editor'), doc: stored }}
        onSubmit={onSubmit}
      >
        <SaveButton />
      </DocForm>,
    )
    fireEvent.change(labelInput(), { target: { value: 'Guides' } })
    await save()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('shows the errors prop over its own message', () => {
    const { container } = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        errors={{ label: 'Taken on the server' }}
        onSubmit={() => {}}
      />,
    )
    fireEvent.change(labelInput(), { target: { value: '' } })
    fireEvent.focusOut(labelInput())
    expect(fieldError(container, 'label')).toBe('Taken on the server')
  })

  it('turns the schema checks off with validate={false}', async () => {
    const onSubmit = vi.fn()
    const { container } = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        validate={false}
        onSubmit={onSubmit}
      >
        <SaveButton />
      </DocForm>,
    )
    fireEvent.change(labelInput(), { target: { value: '' } })
    fireEvent.focusOut(labelInput())
    expect(fieldError(container, 'label')).toBeNull()
    await save()
    expect(onSubmit).toHaveBeenCalledWith({ label: '' }, expect.anything())
  })

  it('runs fieldValidators in place of a field’s schema check', async () => {
    const onSubmit = vi.fn()
    const seen: Array<unknown> = []
    const { container } = render(
      <DocForm
        collection="link"
        defaultValue={stored}
        fieldValidators={{
          label: ({ value, doc, field, schemaError }) => {
            seen.push([field.name, doc.clicks, schemaError])
            if (schemaError) return `${schemaError}, please`
            return value === 'Docs!' ? 'No exclamation marks' : undefined
          },
          externalUrl: false,
        }}
        onSubmit={onSubmit}
      >
        <SaveButton />
      </DocForm>,
    )
    fireEvent.change(labelInput(), { target: { value: '' } })
    fireEvent.focusOut(labelInput())
    expect(fieldError(container, 'label')).toBe('Label is required, please')
    expect(seen[0]).toEqual(['label', 3, 'Label is required'])

    fireEvent.change(labelInput(), { target: { value: 'Docs!' } })
    await save()
    expect(fieldError(container, 'label')).toBe('No exclamation marks')
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'external' },
    })
    fireEvent.change(screen.getByLabelText('External URL'), {
      target: { value: 'not a url' },
    })
    fireEvent.change(labelInput(), { target: { value: 'Docs' } })
    await save()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('DocForm renderers', () => {
  const product: Collection = {
    name: 'product',
    label: 'Products',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'rating', label: 'Rating', type: 'rating' },
      { name: 'sku', label: 'SKU', type: 'text', input: 'sku' },
    ],
  }
  const doc: Doc = { title: 'Lamp', rating: 3, sku: 'L-1' }

  beforeEach(() => {
    defineCms({
      collections: [product],
      blockTypes: [],
      fieldTypes: [
        defineFieldType({ name: 'rating', schema: () => z.number().min(0) }),
      ],
    })
  })

  const Sku = ({ value }: FieldInputProps) => (
    <output aria-label="sku input">{String(value)}</output>
  )
  const Stars = ({ value }: FieldInputProps) => (
    <output aria-label="stars input">{'★'.repeat(Number(value))}</output>
  )
  const renderers: CmsRenderers = {
    inputs: { sku: Sku },
    fieldTypes: { rating: { input: Stars } },
  }

  it('passes renderers to FieldInput for named inputs and custom field types', () => {
    render(
      <DocForm
        collection="product"
        defaultValue={doc}
        renderers={renderers}
        onSubmit={() => {}}
      />,
    )
    expect(screen.getByLabelText('sku input').textContent).toBe('L-1')
    expect(screen.getByLabelText('stars input').textContent).toBe('★★★')
    expect(screen.getByLabelText('Title')).toBeTruthy()
  })

  it('puts fieldRenderers first, then FieldInput with renderers', () => {
    const seen: Array<CmsRenderers | undefined> = []
    const Rating: DocFormFieldRenderer = (props) => {
      seen.push(props.renderers)
      return <output aria-label="rating override">{String(props.value)}</output>
    }
    render(
      <DocForm
        collection="product"
        defaultValue={doc}
        renderers={renderers}
        fieldRenderers={{ rating: Rating }}
        onSubmit={() => {}}
      />,
    )
    expect(screen.getByLabelText('rating override').textContent).toBe('3')
    expect(screen.queryByLabelText('stars input')).toBeNull()
    expect(screen.getByLabelText('sku input')).toBeTruthy()
    expect(seen.at(-1)).toBe(renderers)
  })

  it('takes renderers from useDocForm when DocForm renders a parent-held form', () => {
    function Editor() {
      const editor = useDocForm({
        collection: 'product',
        defaultValue: doc,
        renderers,
        onSubmit: () => {},
      })
      return <DocForm form={editor} />
    }
    render(<Editor />)
    expect(screen.getByLabelText('stars input')).toBeTruthy()
  })
})
