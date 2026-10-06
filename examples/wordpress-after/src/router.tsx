import { createRouter } from '@tanstack/react-router'
// Register this app's content model (collections, blocks, seed) with the CMS
// core BEFORE any route loader or server function runs. Import for side effect.
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
