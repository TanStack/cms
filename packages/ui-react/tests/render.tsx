import { act, render } from '@testing-library/react'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { normalizeSession } from '@tanstack/cms-core'
import { CmsAuthProvider } from '../src/lib/auth'
import type { ReactNode } from 'react'
import type { CmsSession } from '@tanstack/cms-core'

export function sessionFor(role: string | null): CmsSession {
  if (role === null) return normalizeSession(null)
  return normalizeSession({ id: `u-${role}`, name: role, role })
}

/** Render `ui` inside a memory router and the CMS auth context. */
export async function renderWithCms(
  ui: () => ReactNode,
  options: { role?: string | null; session?: CmsSession; path?: string } = {},
) {
  const session =
    options.session ??
    sessionFor(options.role === undefined ? 'admin' : options.role)
  const rootRoute = createRootRoute({
    component: () => (
      <CmsAuthProvider initialSession={session}>{ui()}</CmsAuthProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [options.path ?? '/'] }),
  })
  let result!: ReturnType<typeof render>
  await act(async () => {
    result = render(<RouterProvider router={router} />)
    await router.load()
  })
  return { ...result, router }
}
