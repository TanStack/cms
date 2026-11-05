import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { routeTree } from './routeTree.gen'

/** Router context — routes reach the query client via `loader: ({ context }) => context.queryClient…`. */
export interface DemoRouterContext {
  queryClient: QueryClient
}

export const getRouter = () => {
  const queryClient = new QueryClient()
  const router = createRouter({
    routeTree,
    context: { queryClient } satisfies DemoRouterContext,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
  // Dehydrates query-cache state on the server and hydrates it in the browser,
  // so `queryClient.ensureQueryData` in loaders streams with the document.
  setupRouterSsrQueryIntegration({ router, queryClient })
  return router
}
