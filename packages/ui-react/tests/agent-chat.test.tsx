// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { defineCms, normalizeSession } from '@tanstack/cms-core'
import { AgentChat } from '../src/components/agent-chat'
import { CmsAuthProvider } from '../src/lib/auth'

const api = vi.hoisted(() => ({ agentChat: vi.fn(), approveChange: vi.fn() }))
vi.mock('@tanstack/cms-api/start', () => api)
beforeEach(() => {
  defineCms({ collections: [], blockTypes: [] })
  vi.clearAllMocks()
})
afterEach(cleanup)
const session = (role = 'admin') => ({
  ...normalizeSession({ id: role, role }),
  ai: { text: true, image: false },
})
const view = (role = 'admin') => (
  <CmsAuthProvider initialSession={session(role)}>
    <AgentChat />
  </CmsAuthProvider>
)
async function send() {
  await waitFor(() =>
    expect(
      (screen.getByLabelText('Message the assistant') as HTMLTextAreaElement)
        .disabled,
    ).toBe(false),
  )
  fireEvent.change(screen.getByLabelText('Message the assistant'), {
    target: { value: 'Show my recipes.' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}
it('renders grounded query records and proposes a record with an optimistic human approval', async () => {
  api.agentChat.mockResolvedValue({
    reply: 'One recipe and one proposal.',
    toolResults: [
      {
        name: 'search_documents',
        kind: 'read',
        status: 'success',
        result: { total: 1, items: [{ id: 'cake', doc: { title: 'Cake' } }] },
      },
      {
        name: 'save_document',
        kind: 'write',
        status: 'success',
        result: {
          id: 'soup',
          collection: 'recipes',
          doc: { title: 'Soup' },
          state: {
            label: 'In review',
            published: false,
            revision: 0,
            changeSet: {
              id: 'proposal',
              version: 7,
              source: 'agent',
              publishAt: null,
            },
          },
          availableActions: [],
        },
      },
    ],
  })
  api.approveChange.mockResolvedValue({})
  render(view())
  await send()
  expect(await screen.findByRole('cell', { name: 'Cake' })).toBeTruthy()
  expect(screen.getByText('Query results · 1 found')).toBeTruthy()
  expect(api.approveChange).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Approve record' }))
  await screen.findByText('Record approved.')
  expect(api.approveChange).toHaveBeenCalledWith({
    data: { id: 'proposal', expectedVersion: 7 },
  })
  expect(api.agentChat.mock.calls[0][0].data.includeToolResults).toBe(true)
})
it('clears the conversation on a role change and ignores a previous session response', async () => {
  let finish: (value: unknown) => void = () => {}
  api.agentChat.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const mounted = render(view())
  await send()
  mounted.rerender(view('viewer'))
  await screen.findByText(/Your role does not allow AI chat/)
  finish({ reply: 'Private old-session response.', toolResults: [] })
  await waitFor(() =>
    expect(screen.queryByText('Private old-session response.')).toBeNull(),
  )
  expect(screen.queryByLabelText('Message the assistant')).toBeNull()
})
