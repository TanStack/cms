import {
  createCms,
  definePlugin,
  getCmsConfig,
  runWithCmsConfig,
} from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { createMarkdownStorage } from '@tanstack/cms-core/storage'
import { pageview, post } from './collections'

const base = {
  collections: { post },
  blockTypes: [],
}

runWithCmsConfig({ ...base, collections: {} }, () => {})

runWithCmsConfig(
  { ...base, collections: { ...getCmsConfig().collections, pageview } },
  () => {},
)

export const analytics = definePlugin({ name: 'analytics', collections: { pageview } })

export const typed: CmsConfig = { ...base, collections: { post: post } }

export const instance = createCms({ ...base, collections: { 'blog-post': post } })

export const storage = createMarkdownStorage({
  collections: { post: { dir: 'content/posts' } },
})

export const already = createCms({ collections: [post], blockTypes: [] })
