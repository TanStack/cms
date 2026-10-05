import { createRouter } from '@tanstack/react-router'
// Register the migrated content model with the CMS core BEFORE any route loader
// or server function runs. Import for side effect.
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
