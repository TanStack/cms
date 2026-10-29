/**
 * Live TanStack DB collections over the CRM's CMS collections.
 * Follows the `examples/data-sqlite` pattern: reads and writes go through the
 * CMS HTTP API so validation, revisions, and the review queue stay intact.
 */
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { createCmsClient } from '@tanstack/cms-client'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'

export const queryClient = new QueryClient()

export const cmsClient = createCmsClient({ baseUrl: '' })

export interface PersonRow {
  id?: string
  name: string
  photo?: string
  headline: string
  org?: string
  role?: string
  location?: string
  website?: string
  github?: string
  linkedin?: string
  bluesky?: string
  xHandle?: string
  interests?: Array<string>
  tags?: Array<string>
  tier?: 'tier-1' | 'tier-2' | 'tier-3' | 'unranked'
  notes?: string
  enrichmentStatus?:
    | 'new'
    | 'enriching'
    | 'enriched'
    | 'needs-disambiguation'
    | 'stale'
  enrichedAt?: string
  lastContactAt?: string
  published: boolean
}

export interface OrganisationRow {
  id?: string
  name: string
  whatTheyDo?: string
  website?: string
  published: boolean
}

export interface InteractionRow {
  id?: string
  person: string
  date: string
  kind: 'met' | 'emailed' | 'talked' | 'panel' | 'call' | 'intro'
  summary: string
  followUp?: string
  event?: string
  published: boolean
}

export interface EventRow {
  id?: string
  name: string
  startsAt: string
  location?: string
  url?: string
  published: boolean
}

export interface TalkRow {
  id?: string
  title: string
  speaker: string
  event: string
  hook?: string
  published: boolean
}

export interface PersonSourceRow {
  id?: string
  person: string
  field: string
  sourceUrl: string
  fetchedAt: string
  confidence: 'high' | 'medium' | 'low'
  note?: string
  published: boolean
}

export const peopleCollection = createCollection(
  createCmsCollectionOptions<PersonRow>(cmsClient, queryClient, 'person', {
    getKey: (row) => String(row.id),
    refetchInterval: 4000,
  }),
)

export const organisationsCollection = createCollection(
  createCmsCollectionOptions<OrganisationRow>(
    cmsClient,
    queryClient,
    'organisation',
    {
      getKey: (row) => String(row.id),
      refetchInterval: 8000,
    },
  ),
)

export const interactionsCollection = createCollection(
  createCmsCollectionOptions<InteractionRow>(
    cmsClient,
    queryClient,
    'interaction',
    {
      getKey: (row) => String(row.id),
      refetchInterval: 4000,
    },
  ),
)

export const eventsCollection = createCollection(
  createCmsCollectionOptions<EventRow>(cmsClient, queryClient, 'event', {
    getKey: (row) => String(row.id),
    refetchInterval: 8000,
  }),
)

export const talksCollection = createCollection(
  createCmsCollectionOptions<TalkRow>(cmsClient, queryClient, 'talk', {
    getKey: (row) => String(row.id),
    refetchInterval: 8000,
  }),
)

export const personSourcesCollection = createCollection(
  createCmsCollectionOptions<PersonSourceRow>(
    cmsClient,
    queryClient,
    'personSource',
    {
      getKey: (row) => String(row.id),
      refetchInterval: 4000,
    },
  ),
)
