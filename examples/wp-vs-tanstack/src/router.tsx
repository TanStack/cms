import { createRouter } from '@tanstack/react-router'
// Register the content model (collections, blocks, theme, seed) before any
// loader or server function runs. Import for side effect.
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
