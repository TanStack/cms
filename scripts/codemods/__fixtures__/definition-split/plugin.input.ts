import { defineEventHandler, definePlugin } from '@tanstack/cms-core'
import { definePlugin as defineNitroPlugin } from 'nitro'
import { pageview } from './pageview'

export const analytics = definePlugin({
  name: 'analytics',
  collections: [pageview],
  adminNav: [{ label: 'Analytics', to: '/analytics' }],
  eventHandlers: [
    defineEventHandler({
      id: 'rollup',
      on: 'document.published',
      run: async () => {},
    }),
  ],
  onEvent: (event) => console.log(event.id),
})

export const pure = definePlugin({ name: 'pure', collections: [pageview] })

export const wired = definePlugin({ definition: pure })

// @ts-expect-error the flat form is rejected
export const rejected = definePlugin({ name: 'flat' })

export default defineNitroPlugin(() => {})
