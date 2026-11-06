import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './cms/definition'

const routesDirectory = './app/routes'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tanstackStart({
      router: {
        routesDirectory,
        virtualRouteConfig: cmsVirtualRoutes({
          routesDirectory,
          generatedDirectory: '.cms-routes',
          // This app serves its own API.
          include: { api: false },
          routes: { notFound: false, settings: false },
          plugins: [analytics],
        }),
      },
    }),
  ],
})
