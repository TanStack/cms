/**
 * Snapshots what the package routes derive from every starter, example, and
 * app config with public content: the `<head>` `cmsHead` builds for `p.$id` /
 * `post.$id` (description, image, dates, JSON-LD), the collection roles the
 * on-page editor and the home page's post cards read, and those cards.
 *
 * A collection is public when it has a `path` or a `publicPrefix`, or is
 * the `page` / `post` collection the package routes render. Each is rendered for a generated
 * document that fills every top-level field (the `seo` group left empty, so
 * the roles decide) and for up to two seed documents.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  cmsHead,
  collections,
  getCmsConfig,
  getCollectionRoles,
  normalizeFieldOptions,
} from '../../packages/core/src/index'
import type { Collection, Doc, Field } from '../../packages/core/src/index'

const tmp = mkdtempSync(join(tmpdir(), 'cms-seo-snapshots-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const TARGETS: Record<string, () => Promise<unknown>> = {
  'starters/admin-only': async () =>
    (
      await import('../../starters/admin-only/src/cms.config')
    ).registerAdminOnlyCms(),
  'starters/contact-cards': async () =>
    (
      await import('../../starters/contact-cards/src/cms.config')
    ).registerContactCardsCms(),
  'starters/directory-listings': async () =>
    (
      await import('../../starters/directory-listings/src/cms.config')
    ).registerDirectoryListingsCms(),
  'starters/documentation-kb': async () =>
    (
      await import('../../starters/documentation-kb/src/cms.config')
    ).registerDocumentationKbCms(),
  'starters/ecommerce-storefront': async () =>
    (
      await import('../../starters/ecommerce-storefront/src/cms.config')
    ).registerEcommerceStorefrontCms(),
  'starters/editorial-publication': async () =>
    (
      await import('../../starters/editorial-publication/src/cms.config')
    ).registerEditorialPublicationCms(),
  'starters/existing-app': async () =>
    (
      await import('../../starters/existing-app/src/cms.config')
    ).registerExistingAppCms({ dataDir: tmp }),
  'starters/headless-api': async () =>
    (
      await import('../../starters/headless-api/src/cms.config')
    ).registerHeadlessCms(),
  'starters/membership-course': async () =>
    (
      await import('../../starters/membership-course/src/cms.config')
    ).registerMembershipCourseCms(),
  'starters/multi-tenant-fleet': async () =>
    (
      await import('../../starters/multi-tenant-fleet/src/cms.config')
    ).registerMultiTenantFleetCms(),
  'starters/runtime-tables': async () =>
    (
      await import('../../starters/runtime-tables/src/cms.config')
    ).registerRuntimeTablesCms(),
  'starters/team-ops': async () =>
    (
      await import('../../starters/team-ops/src/cms.config')
    ).registerTeamOpsCms(),
  'starters/themed-smb-site': async () =>
    (
      await import('../../starters/themed-smb-site/src/cms.config')
    ).registerThemedSmbCms(),
  'examples/astro-starlight-after': () =>
    import('../../examples/astro-starlight-after/src/cms.config'),
  'examples/blog': () => import('../../examples/blog/src/cms.config'),
  'examples/blog-voting': () =>
    import('../../examples/blog-voting/src/cms.config'),
  'examples/db-federated': () =>
    import('../../examples/db-federated/src/cms.config'),
  'examples/db-markdown': () =>
    import('../../examples/db-markdown/src/cms.config'),
  'examples/db-sqlite': () => import('../../examples/db-sqlite/src/cms.config'),
  'examples/emdash-after': () =>
    import('../../examples/emdash-after/src/cms.config'),
  'examples/payload-after': () =>
    import('../../examples/payload-after/src/cms.config'),
  'examples/picks': () => import('../../examples/picks/src/cms.config'),
  'examples/wordpress-after': () =>
    import('../../examples/wordpress-after/src/cms.config'),
  'app/base': () => import('../../app/base/src/cms.config'),
  'app/prm': () => import('../../app/prm/src/cms.config'),
}

function isPublic(collection: Collection): boolean {
  if (collection.system) return false
  return Boolean(
    collection.path ||
    collection.publicPrefix !== undefined ||
    collection.name === 'page' ||
    collection.name === 'post',
  )
}

function sampleValue(field: Field): unknown {
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'richtext':
    case 'slug':
      return `${field.label} text`
    case 'email':
      return `${field.name}@example.com`
    case 'url':
      return `https://example.com/${field.name}`
    case 'image':
      return `/api/media/${field.name}.png`
    case 'date':
      return '2026-01-15'
    case 'datetime':
      return '2026-01-15T09:30:00.000Z'
    case 'number':
      return 1
    case 'boolean':
      return field.name === 'published'
    case 'select':
      return normalizeFieldOptions(field.options)[0]?.value
    case 'multiselect': {
      const first = normalizeFieldOptions(field.options)[0]?.value
      return first ? [first] : []
    }
    case 'blocks':
      return [
        {
          _type: 'hero',
          heading: 'Hero heading',
          subheading: 'Hero subheading',
          image: '/api/media/hero-block.png',
        },
      ]
    default:
      return undefined
  }
}

function sampleDoc(collection: Collection): Doc {
  const doc: Record<string, unknown> = {}
  for (const field of collection.fields) {
    const value = sampleValue(field)
    if (value !== undefined) doc[field.name] = value
  }
  doc.published = true
  doc._updatedAt = '2026-02-01T00:00:00.000Z'
  return doc as Doc
}

/** `postCard()` in `routes/index.tsx`. */
function postCard(collection: Collection, doc: Doc) {
  const roles = getCollectionRoles(collection)
  const field = (name: string | undefined) =>
    name && typeof doc[name] === 'string' ? doc[name] : ''
  return {
    title: field(roles.title),
    image: field(roles.image),
    summary: field(roles.summary),
    byline: field(roles.byline),
  }
}

function render(collection: Collection, doc: Doc) {
  const head = cmsHead(doc, { collection: collection.name, jsonLd: true })
  return {
    meta: Object.fromEntries(
      head.meta.map((m) => [
        m.name ?? m.property ?? 'title',
        m.content ?? m.title,
      ]),
    ),
    jsonLd: head.scripts.map((s) => JSON.parse(s.children) as unknown),
    ...(collection.name === 'post' ? { card: postCard(collection, doc) } : {}),
  }
}

describe('package-route SEO and roles', () => {
  for (const [id, load] of Object.entries(TARGETS)) {
    it(id, async () => {
      await load()
      const seed = getCmsConfig().seed?.documents ?? {}
      const out: Record<string, unknown> = {}
      for (const collection of Object.values(collections())) {
        if (!isPublic(collection)) continue
        const docs: Record<string, unknown> = {
          '(generated)': render(collection, sampleDoc(collection)),
        }
        for (const [docId, doc] of Object.entries(
          seed[collection.name] ?? {},
        ).slice(0, 2)) {
          docs[docId] = render(collection, doc)
        }
        out[collection.name] = {
          roles: getCollectionRoles(collection),
          docs,
        }
      }
      if (!Object.keys(out).length) return
      await expect(`${JSON.stringify(out, null, 2)}\n`).toMatchFileSnapshot(
        `./__snapshots__/${id.replace('/', '__')}.json`,
      )
    })
  }
})
