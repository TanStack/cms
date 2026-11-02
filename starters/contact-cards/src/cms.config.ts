import { z } from 'zod'
import {
  defineCms,
  defineCollection,
  defineOp,
} from '@tanstack/cms-core'
import { queryDocumentSummaries } from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

/**
 * Class #10 Starter: Contact Cards (`contact-cards`).
 *
 * Implements the 6-part Class #10 architectural combination at starter scale:
 * 1. Domain schema (`person` + `relationship`) on the CMS database.
 * 2. Bespoke card + timeline views built only from `@tanstack/cms-ui-react/tools`.
 * 3. Canned admin restricted to Review only (`/review`).
 * 4. Agent surface split: staged `/agent` writes + read-only `/ask` operation.
 * 5. Per-agent MCP actors (`agent:card-assistant`) reaching the same ops and S3 governance.
 * 6. Faceted search by what-people-do (`whatTheyDo` / `specialty`).
 */
export const REVIEW_ONLY_ROUTES_CONFIG = {
  include: {
    public: false,
    content: false,
    agent: false,
    settings: false,
    review: true,
  },
} as const

export const SEED_PEOPLE = [
  {
    id: 'ada-lovelace',
    doc: {
      name: 'Ada Lovelace',
      whatTheyDo: 'Compiler & analytical engine architect',
      specialty: 'compilers',
      organization: 'Analytical Lab',
      published: true,
    },
  },
  {
    id: 'grace-hopper',
    doc: {
      name: 'Grace Hopper',
      whatTheyDo: 'Linker & COBOL language pioneer',
      specialty: 'compilers',
      organization: 'US Navy',
      published: true,
    },
  },
  {
    id: 'margaret-hamilton',
    doc: {
      name: 'Margaret Hamilton',
      whatTheyDo: 'Apollo flight software systems lead',
      specialty: 'systems',
      organization: 'MIT Instrumentation Lab',
      published: true,
    },
  },
]

export function registerContactCardsCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const actor = request.headers.get('x-actor')
      if (!actor) return { id: 'owner-1', name: 'Owner', role: 'admin' }
      if (actor.startsWith('agent:')) {
        return { id: actor, name: actor, role: 'agent-actor' }
      }
      if (actor === 'ask-reader') {
        return { id: 'ask-reader', name: 'Ask Reader', role: 'viewer' }
      }
      return { id: actor, name: actor, role: 'admin' }
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    roles: {
      'agent-actor': ['content.read', 'content.write', 'agent.use'],
    },
    collections: {
      person: defineCollection({
        name: 'person',
        label: 'People',
        titleField: 'name',
        fields: [
          { name: 'name', label: 'Full Name', type: 'text', required: true },
          {
            name: 'whatTheyDo',
            label: 'What They Do',
            type: 'text',
            required: true,
          },
          {
            name: 'specialty',
            label: 'Specialty Facet',
            type: 'select',
            options: ['compilers', 'systems', 'design', 'product'],
            defaultValue: 'systems',
          },
          { name: 'organization', label: 'Organization', type: 'text' },
        ],
      }),
      relationship: defineCollection({
        name: 'relationship',
        label: 'Relationships & Interactions',
        titleField: 'summary',
        fields: [
          { name: 'summary', label: 'Summary', type: 'text', required: true },
          {
            name: 'person',
            label: 'Person',
            type: 'relation',
            collection: 'person',
          },
          {
            name: 'occurredAt',
            label: 'Occurred At',
            type: 'date',
          },
        ],
      }),
    },
    ops: [
      // Read-only `/ask` contract: answers over the data with citations; can never write.
      defineOp({
        name: 'askContacts',
        method: 'GET',
        access: 'content.read',
        description:
          'Read-only /ask query over people and what they do, returning cited matches.',
        input: z.object({
          question: z.string().min(1),
          specialty: z.string().optional(),
        }),
        run: async (input) => {
          const summary = await queryDocumentSummaries({
            collection: 'person',
            search: input.question,
            columns: ['name', 'whatTheyDo', 'specialty', 'organization'],
          })
          const filtered = input.specialty
            ? summary.items.filter(
                (i) => i.values?.specialty === input.specialty,
              )
            : summary.items
          if (filtered.length === 0) {
            return {
              answer: 'Not in the data.',
              citations: [] as Array<string>,
            }
          }
          return {
            answer: filtered
              .map(
                (i) =>
                  `${String(i.values?.name ?? i.title)} (${String(i.values?.specialty ?? '')}): ${String(i.values?.whatTheyDo ?? '')}`,
              )
              .join('; '),
            citations: filtered.map((i) => `person:${i.id}`),
          }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
