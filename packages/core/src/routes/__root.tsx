import {
  HeadContent,
  Link,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router'
import { WebMcpBadge } from '../lib/webmcp'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'TanStack CMS' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
})

function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/' }}
      className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 data-[status=active]:bg-neutral-900 data-[status=active]:text-white"
    >
      {children}
    </Link>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="bg-neutral-50 text-neutral-900">
      <head>
        <HeadContent />
      </head>
      <body>
        <div className="mx-auto max-w-5xl px-6 py-8">
          <header className="mb-8 flex items-center gap-4">
            <Link to="/" className="text-xl font-bold tracking-tight">
              TanStack CMS
            </Link>
            <nav className="flex items-center gap-1">
              <NavLink to="/">Content</NavLink>
              <NavLink to="/agent">Content agent</NavLink>
              <NavLink to="/review">Review queue</NavLink>
            </nav>
          </header>
          {children}
        </div>
        <WebMcpBadge />
        <Scripts />
      </body>
    </html>
  )
}
