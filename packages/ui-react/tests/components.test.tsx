// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { AdminShell } from '../src/components/admin-shell'
import { CollectionSection, columnFields } from '../src/components/content-list'
import { FieldInput } from '../src/components/editor/field-input'
import { LocaleControls } from '../src/components/editor/locale-controls'
import { BlocksView } from '../src/components/blocks-view'
import { editorError } from '../src/lib/editor-errors'
import { renderWithCms, sessionFor } from './render'
import type { Collection } from '@tanstack/cms-core'
import type { DocSummary } from '@tanstack/cms-core/server'

const bulkDocuments = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/cms-api/start', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  bulkDocuments,
}))

const post: Collection = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  admin: { columns: ['author'] },
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'author', label: 'Author', type: 'text', required: false },
    { name: 'tags', label: 'Tags', type: 'multiselect', options: ['a', 'b'] },
  ],
}

beforeEach(() => {
  defineCms({
    collections: [post],
    blockTypes: [
      {
        type: 'hero',
        label: 'Hero',
        fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
      },
    ],
  })
  localStorage.clear()
  bulkDocuments.mockReset()
})

afterEach(cleanup)

const items: Array<DocSummary> = [
  {
    id: 'one',
    collection: 'post',
    title: 'First post',
    published: true,
    pending: false,
    values: { author: 'Ada' },
  },
  {
    id: 'two',
    collection: 'post',
    title: 'Second post',
    published: false,
    pending: true,
    values: { author: 'Grace' },
  },
]

function list(role = 'admin') {
  return renderWithCms(
    () => (
      <CollectionSection
        collection="post"
        items={items}
        total={2}
        focused
        page={1}
        pageSize={25}
        sort={{ field: 'updatedAt', dir: 'desc' }}
      />
    ),
    { role },
  )
}

describe('AdminShell', () => {
  it('shows navigation by permission and marks landmarks', async () => {
    await renderWithCms(() => <AdminShell>body</AdminShell>, { role: 'editor' })
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByRole('link', { name: 'Content' })).toBeTruthy()
    expect(within(nav).getByRole('link', { name: 'Review queue' })).toBeTruthy()
    expect(within(nav).queryByRole('link', { name: 'Settings' })).toBeNull()
    expect(screen.getByRole('main').textContent).toBe('body')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBeTruthy()
  })

  it('blocks users without a CMS role', async () => {
    await renderWithCms(() => <AdminShell>secret</AdminShell>, { role: null })
    expect(screen.queryByText('secret')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'CMS access required' }),
    ).toBeTruthy()
  })

  it('uses translated messages', async () => {
    defineCms({
      collections: [post],
      blockTypes: [],
      admin: { messages: { 'nav.content': 'Inhalte' } },
    })
    await renderWithCms(() => <AdminShell>x</AdminShell>)
    expect(screen.getByRole('link', { name: 'Inhalte' })).toBeTruthy()
  })
})

describe('CollectionSection', () => {
  it('uses admin theme tokens for table surfaces and selected rows', async () => {
    await list()
    const table = screen.getByRole('table')
    expect(table.parentElement?.className).toContain(
      'bg-[var(--cms-admin-surface)]',
    )
    expect(table.querySelector('thead')?.className).toContain(
      'bg-[var(--cms-admin-surface-2)]',
    )
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select all on this page' }),
    )
    expect(within(table).getByText('Ada').closest('tr')?.className).toContain(
      'bg-[var(--cms-admin-accent-soft)]',
    )
  })

  it('uses admin theme tokens for create form inputs', async () => {
    await list()
    fireEvent.click(screen.getByRole('button', { name: '+ New Posts' }))

    for (const label of ['Title', 'Document ID / Slug']) {
      const input = screen.getByRole('textbox', { name: label })
      expect(input.className).toContain('bg-[var(--cms-admin-surface)]')
      expect(input.className).toContain('text-[var(--cms-admin-fg)]')
      expect(input.className).not.toContain('bg-white')
    }
  })

  it('renders configured columns and status', async () => {
    await list()
    const table = screen.getByRole('table')
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent?.replace(/[▲▼]/g, '').trim())
    expect(headers).toEqual(['', 'Title', 'Author', 'Status', 'Updated'])
    expect(within(table).getByText('Ada')).toBeTruthy()
    expect(within(table).getByText('awaiting review')).toBeTruthy()
    expect(
      screen
        .getByRole('columnheader', { name: /Updated/ })
        .getAttribute('aria-sort'),
    ).toBe('descending')
  })

  it('toggles columns from the picker and remembers the choice', async () => {
    await list()
    const tags = screen.getByRole('checkbox', { name: 'Tags' })
    fireEvent.click(tags)
    expect(screen.getByRole('columnheader', { name: /Tags/ })).toBeTruthy()
    expect(localStorage.getItem('tanstack-cms:columns:post')).toBe(
      JSON.stringify(['author', 'tags']),
    )
  })

  it('selects rows and runs a bulk action', async () => {
    bulkDocuments.mockResolvedValue({
      ok: true,
      results: [
        { id: 'one', ok: true },
        { id: 'two', ok: true },
      ],
    })
    await list()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select all on this page' }),
    )
    const toolbar = screen.getByRole('toolbar', { name: '2 selected' })
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: 'Publish' }))
    })
    expect(bulkDocuments).toHaveBeenCalledWith({
      data: { collection: 'post', ids: ['one', 'two'], action: 'publish' },
    })
    expect(screen.getByRole('status').textContent).toMatch(
      /Publish: 2 succeeded, 0 failed/,
    )
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('hides selection for roles that cannot publish or delete', async () => {
    await list('author')
    expect(
      screen.queryByRole('checkbox', { name: 'Select all on this page' }),
    ).toBeNull()
  })
})

describe('FieldInput', () => {
  it('labels grouped inputs and reports toggles', async () => {
    const onChange = vi.fn()
    await renderWithCms(() => (
      <FieldInput
        field={post.fields[2]!}
        value={['a']}
        changed={false}
        onChange={onChange}
      />
    ))
    const group = screen.getByRole('group', { name: 'Tags' })
    const a = within(group).getByRole('button', { name: /a/ })
    expect(a.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(group).getByRole('button', { name: /b/ }))
    expect(onChange).toHaveBeenCalledWith(['a', 'b'])
  })

  it('edits a text field', async () => {
    const onChange = vi.fn()
    await renderWithCms(() => (
      <FieldInput
        field={post.fields[1]!}
        value="Ada"
        changed={false}
        onChange={onChange}
      />
    ))
    fireEvent.change(screen.getByRole('textbox', { name: /Author/ }), {
      target: { value: 'Grace' },
    })
    expect(onChange).toHaveBeenCalledWith('Grace')
  })
})

describe('FieldInput variants', () => {
  async function field(f: Collection['fields'][number], value: unknown) {
    const onChange = vi.fn()
    await renderWithCms(() => (
      <FieldInput
        field={f}
        value={value as never}
        changed
        onChange={onChange}
      />
    ))
    return onChange
  }

  it('select', async () => {
    const onChange = await field(
      {
        name: 'tone',
        label: 'Tone',
        type: 'select',
        options: ['calm', 'loud'],
      },
      'calm',
    )
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'loud' },
    })
    expect(onChange).toHaveBeenCalledWith('loud')
  })

  it('number', async () => {
    const onChange = await field(
      { name: 'count', label: 'Count', type: 'number' },
      1,
    )
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } })
    expect(onChange).toHaveBeenCalledWith(7)
  })

  it('boolean', async () => {
    const onChange = await field(
      { name: 'featured', label: 'Featured', type: 'boolean' },
      false,
    )
    fireEvent.click(screen.getByRole('checkbox'))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('free-form tags', async () => {
    const onChange = await field(
      { name: 'tags', label: 'Tags', type: 'multiselect' },
      [],
    )
    fireEvent.change(screen.getByPlaceholderText('Comma-separated tags…'), {
      target: { value: 'a, b ,' },
    })
    expect(onChange).toHaveBeenCalledWith(['a', 'b'])
  })

  it('group', async () => {
    const onChange = await field(
      {
        name: 'seo',
        label: 'SEO',
        type: 'group',
        fields: [{ name: 'title', label: 'SEO title', type: 'text' }],
      },
      { title: 'x' },
    )
    expect(screen.getByRole('group', { name: 'SEO' })).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: /SEO title/ }), {
      target: { value: 'y' },
    })
    expect(onChange).toHaveBeenCalledWith({ title: 'y' })
  })

  it('datetime shows local time and saves ISO', async () => {
    const stored = new Date(2026, 4, 3, 9, 30).toISOString()
    const onChange = await field(
      { name: 'startsAt', label: 'Starts at', type: 'datetime' },
      stored,
    )
    const input = document.querySelector<HTMLInputElement>(
      'input[type="datetime-local"]',
    )!
    expect(input.value).toBe('2026-05-03T09:30')
    fireEvent.change(input, { target: { value: '2026-05-04T18:15' } })
    expect(onChange).toHaveBeenCalledWith(
      new Date(2026, 4, 4, 18, 15).toISOString(),
    )
  })

  it('array keeps at least `min` items', async () => {
    await field(
      {
        name: 'links',
        label: 'Links',
        type: 'array',
        min: 1,
        fields: [{ name: 'href', label: 'Href', type: 'text' }],
      },
      [{ href: '/a' }],
    )
    const remove = screen.getByRole('button', { name: 'Remove item 1' })
    expect((remove as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows a validation message under the field', async () => {
    await renderWithCms(() => (
      <FieldInput
        field={{ name: 'title', label: 'Title', type: 'text' }}
        value=""
        changed={false}
        error="Required"
        onChange={() => {}}
      />
    ))
    expect(
      document.querySelector('[data-field-error="title"]')?.textContent,
    ).toBe('Required')
  })
})

describe('editorError', () => {
  it('reads CmsError code and issue details', () => {
    const e = Object.assign(
      new Error('Invalid post document: title: Required'),
      {
        code: 'VALIDATION_FAILED',
        details: [
          { path: ['title'], message: 'Required' },
          { path: ['links', '0', 'href'], message: 'Invalid url' },
        ],
      },
    )
    expect(editorError(e, 'fallback')).toEqual({
      message: 'Invalid post document: title: Required',
      code: 'VALIDATION_FAILED',
      fieldErrors: { title: 'Required', links: '0.href: Invalid url' },
    })
  })

  it('falls back to parsing the message and spotting conflicts', () => {
    expect(
      editorError(
        new Error('Invalid post document: slug: Taken; title: Too short'),
        'x',
      ).fieldErrors,
    ).toEqual({ slug: 'Taken', title: 'Too short' })
    expect(
      editorError(
        new Error(
          'This document was changed by someone else (now at revision 3).',
        ),
        'x',
      ).code,
    ).toBe('CONFLICT')
    expect(editorError('boom', 'Save failed.')).toEqual({
      message: 'Save failed.',
      code: undefined,
      fieldErrors: {},
    })
  })
})

describe('relation picker', () => {
  const authors = Array.from({ length: 250 }, (_, i) => ({
    id: `author-${i}`,
    title: `Author ${i}`,
  }))
  const search = vi.fn(
    async (_collection: string, query: string, limit: number) => {
      const hits = authors.filter((a) => !query || a.title.includes(query))
      return { items: hits.slice(0, limit), total: hits.length }
    },
  )

  beforeEach(() => {
    vi.useFakeTimers()
    search.mockClear()
    defineCms({
      collections: [
        post,
        {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' }],
        },
      ],
      blockTypes: [],
    })
  })
  afterEach(() => vi.useRealTimers())

  async function picker(many: boolean, value: unknown) {
    const onChange = vi.fn()
    await act(async () => {
      render(
        <FieldInput
          field={{
            name: 'author',
            label: 'Author',
            type: 'relation',
            collection: 'author',
            many,
          }}
          value={value as never}
          store={{ author: { 'author-3': { name: 'Author 3' } } }}
          changed={false}
          onChange={onChange}
          relationSearch={search}
        />,
      )
    })
    return onChange
  }

  async function typeQuery(text: string) {
    const box = screen.getByRole('combobox', { name: 'Author' })
    await act(async () => {
      fireEvent.focus(box)
      fireEvent.change(box, { target: { value: text } })
      await vi.advanceTimersByTimeAsync(250)
    })
    return box
  }

  it('finds a target past the first 200 by searching the server', async () => {
    const onChange = await picker(false, '')
    await typeQuery('Author 24')
    expect(search).toHaveBeenLastCalledWith('author', 'Author 24', 20)
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toContain(
      'Author 240 (author-240)',
    )
    fireEvent.click(screen.getByRole('option', { name: /author-248/ }))
    expect(onChange).toHaveBeenCalledWith('author-248')
  })

  it('pages large result sets and supports the keyboard', async () => {
    const onChange = await picker(false, '')
    const box = await typeQuery('')
    expect(screen.getAllByRole('option')).toHaveLength(20)
    expect(screen.getByRole('status').textContent).toMatch(/first 20 matches/)
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box.getAttribute('aria-activedescendant')).toMatch(/author-1$/)
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('author-1')
    expect(box.getAttribute('aria-expanded')).toBe('false')
  })

  it('shows selected titles and adds or removes many-relation values', async () => {
    const onChange = await picker(true, ['author-3'])
    expect(screen.getByText('Author 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Author 3' }))
    expect(onChange).toHaveBeenLastCalledWith([])
    await typeQuery('Author 249')
    fireEvent.click(screen.getByRole('option', { name: /author-249/ }))
    expect(onChange).toHaveBeenLastCalledWith(['author-3', 'author-249'])
  })

  it('reports when nothing matches', async () => {
    await picker(false, '')
    await typeQuery('nobody')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByRole('status').textContent).toBe(
      'No matching Authors documents',
    )
  })

  it('passes relationSearch down to relation fields nested in groups and arrays', async () => {
    await act(async () => {
      render(
        <FieldInput
          field={{
            name: 'credits',
            label: 'Credits',
            type: 'array',
            fields: [
              {
                name: 'byline',
                label: 'Byline',
                type: 'group',
                fields: [
                  {
                    name: 'author',
                    label: 'Author',
                    type: 'relation',
                    collection: 'author',
                  },
                ],
              },
            ],
          }}
          value={[{ byline: { author: '' } }]}
          changed={false}
          onChange={vi.fn()}
          relationSearch={search}
        />,
      )
    })
    await typeQuery('Author 7')
    expect(search).toHaveBeenLastCalledWith('author', 'Author 7', 20)
  })
})

describe('field access', () => {
  const seo = {
    name: 'seo',
    label: 'SEO',
    type: 'group',
    fields: [
      { name: 'title', label: 'SEO title', type: 'text' },
      {
        name: 'notes',
        label: 'Internal notes',
        type: 'text',
        access: { read: ['admin', 'editor'] },
      },
      {
        name: 'canonical',
        label: 'Canonical URL',
        type: 'text',
        access: { write: ['admin'] },
      },
    ],
  } satisfies Collection['fields'][number]

  it('disables every control in a read-only field and says why', async () => {
    await renderWithCms(() => (
      <FieldInput
        field={{
          name: 'tags',
          label: 'Tags',
          type: 'array',
          fields: [{ name: 'label', label: 'Label', type: 'text' }],
        }}
        value={[{ label: 'a' }]}
        changed={false}
        disabled
        onChange={() => {}}
      />
    ))
    expect(
      (screen.getByRole('textbox', { name: /Label/ }) as HTMLInputElement)
        .closest('fieldset')
        ?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      screen
        .getByRole('button', { name: 'Remove item 1' })
        .closest('fieldset[disabled]'),
    ).toBeTruthy()
    expect(screen.getByText('You can’t change this field.')).toBeTruthy()
  })

  it('hides unreadable and locks unwritable sub-fields', async () => {
    const session = sessionFor('author')
    await renderWithCms(
      () => (
        <FieldInput
          field={seo}
          value={{ title: 't', notes: 'n', canonical: '/c' }}
          changed={false}
          access={{ session, doc: null }}
          onChange={() => {}}
        />
      ),
      { session },
    )
    expect(screen.queryByRole('textbox', { name: /Internal notes/ })).toBeNull()
    const title = screen.getByRole('textbox', { name: /SEO title/ })
    expect(title.closest('fieldset[disabled]')).toBeNull()
    const canonical = screen.getByRole('textbox', { name: /Canonical URL/ })
    expect(canonical.closest('fieldset[disabled]')).toBeTruthy()
  })

  it('shows every sub-field to a role the rules allow', async () => {
    const session = sessionFor('admin')
    await renderWithCms(
      () => (
        <FieldInput
          field={seo}
          value={{}}
          changed={false}
          access={{ session, doc: null }}
          onChange={() => {}}
        />
      ),
      { session },
    )
    expect(screen.getByRole('textbox', { name: /Internal notes/ })).toBeTruthy()
    expect(
      screen
        .getByRole('textbox', { name: /Canonical URL/ })
        .closest('fieldset[disabled]'),
    ).toBeNull()
  })

  it('drops list columns the session cannot read', async () => {
    const secret: Collection = {
      ...post,
      fields: [
        ...post.fields,
        {
          name: 'cost',
          label: 'Cost',
          type: 'number',
          access: { read: ['admin'] },
        },
      ],
    }
    defineCms({ collections: [secret], blockTypes: [] })
    expect(
      columnFields('post', sessionFor('admin')).map((f) => f.name),
    ).toEqual(['author', 'tags', 'cost'])
    expect(
      columnFields('post', sessionFor('author')).map((f) => f.name),
    ).toEqual(['author', 'tags'])
  })

  it('enforces field access and disabled state inside BlockEditor', async () => {
    defineCms({
      collections: [post],
      blockTypes: [
        {
          type: 'hero',
          label: 'Hero',
          fields: [
            { name: 'heading', label: 'Heading', type: 'text' },
            {
              name: 'secretNote',
              label: 'Secret note',
              type: 'text',
              access: { read: ['admin'] },
            },
            {
              name: 'lockedTagline',
              label: 'Locked tagline',
              type: 'text',
              access: { write: ['admin'] },
            },
          ],
        },
      ],
    })
    const authorSession = sessionFor('author')
    await renderWithCms(
      () => (
        <FieldInput
          field={{ name: 'blocks', label: 'Blocks', type: 'blocks' }}
          value={[
            {
              _type: 'hero',
              heading: 'Hi',
              secretNote: 'shh',
              lockedTagline: 'locked',
            },
          ]}
          changed={false}
          access={{ session: authorSession, doc: null }}
          onChange={() => {}}
        />
      ),
      { session: authorSession },
    )
    expect(screen.queryByRole('textbox', { name: /Secret note/ })).toBeNull()
    expect(
      screen
        .getByRole('textbox', { name: /Heading/ })
        .closest('fieldset[disabled]'),
    ).toBeNull()
    expect(
      screen
        .getByRole('textbox', { name: /Locked tagline/ })
        .closest('fieldset[disabled]'),
    ).toBeTruthy()
  })
})

describe('LocaleControls', () => {
  function controls(props: Partial<Parameters<typeof LocaleControls>[0]> = {}) {
    const onLocaleChange = vi.fn()
    const rendered = renderWithCms(() => (
      <LocaleControls
        collection="post"
        id="hello"
        locale="en"
        translationOf=""
        existing={['en']}
        canCreate
        onLocaleChange={onLocaleChange}
        {...props}
      />
    ))
    return { onLocaleChange, rendered }
  }

  it('renders nothing without configured locales', async () => {
    const { rendered } = controls()
    const { container } = await rendered
    expect(container.textContent).toBe('')
  })

  it('offers configured locales and opens a prefilled translation', async () => {
    defineCms({
      collections: [post],
      blockTypes: [],
      i18n: {
        locales: [
          { code: 'en', label: 'English' },
          { code: 'de', label: 'Deutsch' },
          { code: 'fr', label: 'Français' },
        ],
      },
    })
    const { onLocaleChange, rendered } = controls({ existing: ['en', 'fr'] })
    const { router } = await rendered
    const locale = screen.getByRole('combobox', { name: 'Locale' })
    expect(
      within(locale)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['en', 'de', 'fr'])
    fireEvent.change(locale, { target: { value: 'de' } })
    expect(onLocaleChange).toHaveBeenCalledWith('de')

    const add = screen.getByRole('combobox', { name: 'Add translation' })
    expect(
      within(add)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['', 'de'])
    fireEvent.change(add, { target: { value: 'de' } })
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Translate into Deutsch' }),
      )
    })
    expect(router.state.location.pathname).toBe('/edit/post/hello-de')
    expect(router.state.location.search).toEqual({
      locale: 'de',
      translationOf: 'hello',
    })
  })

  it('links a translation to its canonical document', async () => {
    defineCms({
      collections: [post],
      blockTypes: [],
      i18n: { locales: [{ code: 'en' }, { code: 'de' }] },
    })
    await controls({
      id: 'hello-de',
      locale: 'de',
      translationOf: 'hello',
      existing: ['en', 'de'],
    }).rendered
    expect(
      screen.getByRole('link', { name: 'hello' }).getAttribute('href'),
    ).toBe('/edit/post/hello')
    expect(
      screen.queryByRole('combobox', { name: 'Add translation' }),
    ).toBeNull()
  })
})

describe('BlocksView', () => {
  it('renders registered blocks', async () => {
    await renderWithCms(() => (
      <BlocksView blocks={[{ _type: 'hero', heading: 'Welcome aboard' }]} />
    ))
    expect(screen.getByText('Welcome aboard')).toBeTruthy()
  })
})
