import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router'
import { getTheme, themeCss } from '@tanstack/cms-core'
import { getAuthSession } from '@tanstack/cms-api/start'
import { CmsAuthProvider, adminThemeScript } from '@tanstack/cms-ui-react'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  beforeLoad: async () => ({ session: await getAuthSession() }),
  loader: ({ context }) => context.session,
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
    </CmsAuthProvider>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const theme = getTheme()
  return (
    <html lang="en">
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
