// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { AdminShell } from '../src/components/admin-shell'
import { CollectionSection } from '../src/components/content-list'
import { FieldInput } from '../src/components/editor/field-input'
import { BlocksView } from '../src/components/blocks-view'
import { renderWithCms } from './render'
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
    collections: { post },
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
        collection={post}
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
      collections: { post },
      blockTypes: [],
      admin: { messages: { 'nav.content': 'Inhalte' } },
    })
    await renderWithCms(() => <AdminShell>x</AdminShell>)
    expect(screen.getByRole('link', { name: 'Inhalte' })).toBeTruthy()
  })
})

describe('CollectionSection', () => {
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

  it('relation', async () => {
    const onChange = vi.fn()
    defineCms({
      collections: {
        post,
        author: {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' }],
        },
      },
      blockTypes: [],
    })
    await renderWithCms(() => (
      <FieldInput
        field={{
          name: 'author',
          label: 'Author',
          type: 'relation',
          collection: 'author',
        }}
        value=""
        store={{ author: { ada: { name: 'Ada' } } }}
        changed={false}
        onChange={onChange}
      />
    ))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ada' } })
    expect(onChange).toHaveBeenCalledWith('ada')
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
