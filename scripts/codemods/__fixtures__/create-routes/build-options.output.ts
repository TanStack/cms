import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './cms/definition'

const routesDirectory = './app/routes'

export default defineConfig({
  plugins: [
    tanstackCms({ routesDirectory, generatedDirectory: '.cms-routes' }),
    tanstackStart({
      router: {
        routesDirectory,
        virtualRouteConfig: createRoutes(definition, {
          // This app serves its own API.
          public: { notFound: false },
          admin: { settings: false },
          api: false,
        }),
      },
    }),
  ],
})
