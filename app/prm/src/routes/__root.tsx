import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  redirect,
} from '@tanstack/react-router'
import {
  CmsAuthProvider,
  CmsMarkdownProvider,
  WebMcpBadge,
  adminThemeScript,
} from '@tanstack/cms-ui-react'
import { reactMarkdownRender } from '@tanstack/cms-ui-react/markdown-react'
import { getTheme, themeCss } from '@tanstack/cms-core'
import { getPrmRootState } from '../instance.functions'
import { PrmInstanceContext } from '../instance-context'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    const state = await getPrmRootState()
    const path = location.pathname
    if (path.startsWith('/api/')) return state
    if (!state.instance.hasUsers && path !== '/setup') {
      throw redirect({ to: '/setup' })
    }
    if (state.instance.hasUsers && path === '/setup') {
      throw redirect({
        to: state.session.isAuthenticated ? '/people' : '/login',
      })
    }
    if (
      state.instance.hasUsers &&
      !state.session.isAuthenticated &&
      path !== '/login' &&
      !path.startsWith('/invite')
    ) {
      throw redirect({ to: '/login', search: { returnTo: path } })
    }
    if (state.session.isAuthenticated && path === '/login') {
      throw redirect({ to: '/people' })
    }
    return state
  },
  loader: ({ context }) => context,
  head: () => {
    const theme = getTheme()
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { title: theme.name },
      ],
      links: [
        { rel: 'stylesheet', href: appCss },
        ...theme.fontLinks.map((href) => ({ rel: 'stylesheet', href })),
      ],
    }
  },
  component: RootComponent,
  shellComponent: RootDocument,
})

function RootComponent() {
  const { session, instance } = Route.useLoaderData()
  return (
    <CmsAuthProvider initialSession={session}>
      <CmsMarkdownProvider render={reactMarkdownRender}>
        <PrmInstanceContext.Provider value={instance}>
          <Outlet />
          <WebMcpBadge />
        </PrmInstanceContext.Provider>
      </CmsMarkdownProvider>
    </CmsAuthProvider>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const theme = getTheme()
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: adminThemeScript }} />
        <style dangerouslySetInnerHTML={{ __html: themeCss(theme) }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
