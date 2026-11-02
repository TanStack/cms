import { Outlet, createRootRoute } from '@tanstack/react-router'

export const Route = createRootRoute({
  component: Shell,
})

function Shell() {
  return (
    <div className="mx-auto max-w-2xl p-8 font-sans">
      <header className="mb-8 border-b pb-4">
        <p className="text-xs uppercase tracking-widest text-neutral-500">
          data layer · static markdown
        </p>
        <h1 className="text-2xl font-bold">Markdown → collections</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Every post below is a <code>.md</code> file in{' '}
          <code>content/posts</code>, marshalled into a typed TanStack DB
          collection. No database, no GraphQL.
        </p>
      </header>
      <Outlet />
    </div>
  )
}
