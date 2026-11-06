import { z } from 'zod'
import {
  CmsError,
  defineCms,
  defineCollection,
  defineOp,
} from '@tanstack/cms-core'
import {
  queryDocumentSummaries,
  readDocument,
  stageWrite,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerDirectoryListingsCms(
  options: { dataDir?: string } = {},
) {
  /**
   * Seam S4: External listing submitters (`submitter:<email>`) are site actors,
   * never CMS staff. They resolve to `null` for CMS staff auth so the canned
   * admin fails closed.
   */
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const actor = request.headers.get('x-actor')
      if (actor === 'staff:moderator') {
        return { id: 'mod-1', name: 'Directory Moderator', role: 'admin' }
      }
      return null
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: [
      defineCollection({
        name: 'listing',
        label: 'Directory Listings',
        titleField: 'businessName',
        summaryField: 'description',
        fields: [
          {
            name: 'businessName',
            label: 'Business Name',
            type: 'text',
            required: true,
          },
          {
            name: 'category',
            label: 'Category Facet',
            type: 'select',
            options: ['bakery', 'plumber', 'clinic', 'roaster'],
            defaultValue: 'roaster',
          },
          {
            name: 'city',
            label: 'City / Location',
            type: 'text',
            required: true,
          },
          {
            name: 'claimedByEmail',
            label: 'Claimed By Email',
            type: 'email',
          },
          { name: 'description', label: 'Description', type: 'textarea' },
        ],
      }),
    ],
    ops: [
      defineOp({
        name: 'submitPublicListing',
        method: 'POST',
        access: 'public',
        description:
          'Untrusted front-end listing submission: enters the Governance review queue (Seam S3) attributed to the submitter actor and is invisible until moderated.',
        input: z.object({
          listingId: z.string().min(1),
          submitterEmail: z.string().email(),
          businessName: z.string().min(1),
          category: z.enum(['bakery', 'plumber', 'clinic', 'roaster']),
          city: z.string().min(1),
          description: z.string().optional(),
        }),
        run: async (input) => {
          const pending = await stageWrite({
            collection: 'listing',
            docId: input.listingId,
            type: 'create',
            doc: {
              businessName: input.businessName,
              category: input.category,
              city: input.city,
              description: input.description ?? '',
              published: true,
            },
            actor: `submitter:${input.submitterEmail}`,
            instruction: 'Public listing submission',
          })
          return { staged: true, pendingId: pending.id }
        },
      }),
      defineOp({
        name: 'claimListing',
        method: 'POST',
        access: 'public',
        description:
          'Submit a claim request for an existing published listing; stages into S3 Governance for moderator approval.',
        input: z.object({
          listingId: z.string().min(1),
          claimantEmail: z.string().email(),
        }),
        run: async (input) => {
          const existing = await readDocument('listing', input.listingId)
          if (!existing || !existing.published) {
            throw new CmsError('Listing not found.', 'NOT_FOUND')
          }
          const pending = await stageWrite({
            collection: 'listing',
            docId: input.listingId,
            type: 'update',
            doc: {
              ...existing,
              claimedByEmail: input.claimantEmail,
            },
            actor: `submitter:${input.claimantEmail}`,
            instruction: `Claim listing by ${input.claimantEmail}`,
          })
          return { staged: true, pendingId: pending.id }
        },
      }),
      defineOp({
        name: 'searchDirectoryListings',
        method: 'GET',
        access: 'public',
        description:
          'Homepage faceted + location search over approved, published listings (Seam S6).',
        input: z.object({
          query: z.string().optional(),
          category: z
            .enum(['bakery', 'plumber', 'clinic', 'roaster'])
            .optional(),
          city: z.string().optional(),
        }),
        run: async (input) => {
          const summary = await queryDocumentSummaries({
            collection: 'listing',
            search: input.query,
            status: 'published',
            columns: ['businessName', 'category', 'city', 'claimedByEmail'],
          })
          const filtered = summary.items.filter((item) => {
            if (input.category && item.values?.category !== input.category) {
              return false
            }
            if (
              input.city &&
              String(item.values?.city ?? '').toLowerCase() !==
                input.city.toLowerCase()
            ) {
              return false
            }
            return true
          })
          return { total: filtered.length, items: filtered }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
