import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router'
import { WebMcpBadge } from '../lib/webmcp'
import { CmsAuthProvider } from '../lib/auth'
import { getTheme, themeCss } from '../lib/theme'
import { getAuthSession } from '../server/api'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  loader: () => getAuthSession(),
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
  const session = Route.useLoaderData()
  return (
    <CmsAuthProvider initialSession={session}>
      <Outlet />
      <WebMcpBadge />
    </CmsAuthProvider>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const theme = getTheme()
  return (
    <html lang="en">
      <head>
        {/* App theme tokens override the :root fallbacks in styles.css. */}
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
