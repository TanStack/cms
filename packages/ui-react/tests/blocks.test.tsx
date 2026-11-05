// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { BlockView, BlocksView } from '../src/components/blocks-view'
import { Diff } from '../src/components/editor/diff'
import { mediaSrcSet } from '../src/lib/media-img'
import type { Block, Collection } from '@tanstack/cms-core'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  )
  defineCms({
    collections: {},
    blockTypes: [
      {
        type: 'stat',
        label: 'Stat',
        fields: [
          { name: 'label', label: 'Label', type: 'text' },
          { name: 'value', label: 'Value', type: 'number' },
        ],
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const builtIns: Array<[Block, string]> = [
  [{ _type: 'hero', heading: 'Big idea', subheading: 'Sub' }, 'Big idea'],
  [
    { _type: 'richText', markdown: '## Section\n\nSome **bold** text' },
    'Section',
  ],
  [{ _type: 'image', image: '/img.png', caption: 'A caption' }, 'A caption'],
  [
    { _type: 'cta', heading: 'Join', label: 'Sign up', href: '/join' },
    'Sign up',
  ],
  [{ _type: 'callout', tone: 'warning', markdown: 'Careful' }, 'Careful'],
  [
    { _type: 'code', code: 'let x = 1', language: 'ts', filename: 'a.ts' },
    'let x = 1',
  ],
  [{ _type: 'columns', left: 'Left side', right: 'Right side' }, 'Right side'],
  [
    { _type: 'embed', url: 'https://example.com/v', caption: 'Video' },
    'https://example.com/v',
  ],
  [{ _type: 'stat', label: 'Users', value: 42 }, 'Users'],
]

describe('BlockView', () => {
  it.each(builtIns)('renders %o', (block, text) => {
    render(<BlockView block={block} />)
    expect(screen.getByText(text)).toBeTruthy()
  })

  it('reports field selection in edit mode', () => {
    const onSelectField = vi.fn()
    render(
      <BlockView block={{ _type: 'hero' }} onSelectField={onSelectField} />,
    )
    fireEvent.click(screen.getByText('Click to add hero heading…'))
    expect(onSelectField).toHaveBeenCalledWith('heading')
    fireEvent.click(screen.getByText('Click to add subheading…'))
    expect(onSelectField).toHaveBeenCalledWith('subheading')
  })

  it('shows placeholders for empty blocks only while editing', () => {
    const { container } = render(<BlockView block={{ _type: 'image' }} />)
    expect(container.innerHTML).toBe('')
    const onSelectField = vi.fn()
    render(
      <BlockView block={{ _type: 'image' }} onSelectField={onSelectField} />,
    )
    fireEvent.click(screen.getByText(/Click to upload/))
    expect(onSelectField).toHaveBeenCalledWith('image')
  })

  it('renders a list of blocks', () => {
    render(
      <BlocksView
        blocks={[
          { _type: 'hero', heading: 'One' },
          { _type: 'cta', label: 'Two' },
        ]}
      />,
    )
    expect(screen.getByText('One')).toBeTruthy()
    expect(screen.getByText('Two')).toBeTruthy()
  })
})

describe('Diff', () => {
  const collection: Collection = {
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'tags', label: 'Tags', type: 'multiselect' },
    ],
  }
  beforeEach(() => {
    defineCms({ collections: { post: collection }, blockTypes: [] })
  })

  it('lists changed fields and wires the decision buttons', () => {
    const onApprove = vi.fn()
    const onReject = vi.fn()
    render(
      <Diff
        collection="post"
        current={{ title: 'Old', tags: [] }}
        proposed={{ title: 'New', tags: ['x', 'y'] }}
        onApprove={onApprove}
        onReject={onReject}
      />,
    )
    expect(screen.getByText('New')).toBeTruthy()
    expect(screen.getByText('x, y')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }))
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }))
    expect(onApprove).toHaveBeenCalledOnce()
    expect(onReject).toHaveBeenCalledOnce()
  })

  it('says when nothing changed', () => {
    render(
      <Diff
        collection="post"
        current={{ title: 'Same' }}
        proposed={{ title: 'Same' }}
        onApprove={() => {}}
        onReject={() => {}}
      />,
    )
    expect(screen.getByText('The agent did not change anything.')).toBeTruthy()
  })
})

describe('mediaSrcSet', () => {
  it('builds responsive candidates for CMS media only', () => {
    expect(mediaSrcSet('/api/media/abc', 640)).toBe(
      '/api/media/abc?w=384&format=auto 384w, /api/media/abc?w=640&format=auto 640w',
    )
    expect(mediaSrcSet('https://cdn.example.com/a.png')).toBeUndefined()
  })
})
