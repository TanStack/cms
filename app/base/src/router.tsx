import { createRouter } from '@tanstack/react-router'
// Register this app's content model before any route loader runs.
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
