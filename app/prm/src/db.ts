/**
 * Live TanStack DB collections over the PRM's CMS collections.
 * Reads and writes go through the CMS HTTP API so validation, revisions,
 * and the optional review queue stay intact.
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
  aliases?: Array<string>
  aliasesText?: string
  pronouns?: string
  photo?: string
  headline: string
  org?: string
  groups?: Array<string>
  role?: string
  location?: string
  email?: string
  phone?: string
  birthday?: string
  address?: string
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

export interface GroupRow {
  id?: string
  name: string
  kind?: 'group' | 'event'
  description?: string
  color?: 'sea' | 'sun' | 'leaf' | 'clay' | 'plum' | 'ink'
  startsAt?: string
  endsAt?: string
  allDay?: boolean
  location?: string
  url?: string
  published: boolean
}

export interface EventRoleRow {
  id?: string
  person: string
  group: string
  role?: string
  title?: string
  hook?: string
  priority?: 'high' | 'medium' | 'low' | 'unranked'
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
  kind:
    | 'met'
    | 'talked'
    | 'call'
    | 'message'
    | 'emailed'
    | 'meeting'
    | 'panel'
    | 'intro'
    | 'other'
  summary: string
  followUp?: string
  group?: string
  event?: string
  loggedBy?: string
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

export const groupsCollection = createCollection(
  createCmsCollectionOptions<GroupRow>(cmsClient, queryClient, 'group', {
    getKey: (row) => String(row.id),
    refetchInterval: 6000,
  }),
)

export const eventRolesCollection = createCollection(
  createCmsCollectionOptions<EventRoleRow>(
    cmsClient,
    queryClient,
    'eventRole',
    {
      getKey: (row) => String(row.id),
      refetchInterval: 6000,
    },
  ),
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
