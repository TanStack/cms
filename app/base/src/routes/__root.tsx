import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  redirect,
} from '@tanstack/react-router'
import { CmsAuthProvider, CmsMarkdownProvider } from '@tanstack/cms-ui-react'
import { reactMarkdownRender } from '@tanstack/cms-ui-react/markdown-react'
import { getBaseState } from '../base.functions'
import { BaseHeader } from '../ui'
import { installPublishedSchemas } from '../schema-registry'
import css from '../styles.css?url'

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    const state = await getBaseState()
    installPublishedSchemas(state.schemas)
    const path = location.pathname
    if (path.startsWith('/api/')) return state
    if (state.needsSetup && path !== '/setup') throw redirect({ to: '/setup' })
    if (!state.needsSetup && path === '/setup')
      throw redirect({ to: state.session.isAuthenticated ? '/' : '/login' })
    if (
      !state.needsSetup &&
      !state.session.isAuthenticated &&
      !['/login', '/accept-invite'].includes(path)
    )
      throw redirect({ to: '/login', search: { returnTo: path } })
    if (state.session.isAuthenticated && path === '/login')
      throw redirect({ to: '/' })
    return state
  },
  loader: ({ context }) => context,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'TanStack Base' },
    ],
    links: [{ rel: 'stylesheet', href: css }],
  }),
  component: Root,
  notFoundComponent: () => (
    <main className="base">
      <h1>Not found</h1>
      <a href="/">Back to your shop</a>
    </main>
  ),
  errorComponent: ({ error }) => (
    <main className="base">
      <h1>Unable to load this page</h1>
      <p role="alert">
        {error instanceof Error ? error.message : 'Please try again.'}
      </p>
      <a href="/">Back to your shop</a>
    </main>
  ),
  shellComponent: ({ children }) => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
})
function Root() {
  const { session, schemas } = Route.useLoaderData()
  installPublishedSchemas(schemas)
  return (
    <CmsAuthProvider initialSession={session}>
      <CmsMarkdownProvider render={reactMarkdownRender}>
        <BaseHeader />
        <Outlet />
      </CmsMarkdownProvider>
    </CmsAuthProvider>
  )
}
