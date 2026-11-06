/**
 * Data model for the Personal Relationship Manager (PRM).
 *
 * Design principles encoded in the schema:
 * - `headline` ("What they do") is first-class and leads every search & card.
 * - `aliases` (AKAs) and `pronouns` are first-class on `person`.
 * - Personal contact fields (`email`, `phone`, `birthday`, `address`) are
 *   writable ONLY by human sessions (`owner` / `member` / `editor` / `admin`)
 *   and rejected for agent / MCP sessions (`author`, `agent-reader`, or `session.agent`).
 * - `group` models both recurring groups ("TanStack", "Creators", "School Parents")
 *   and time-bounded events (`kind: 'event'`, e.g. "Timmy's Birthday Party",
 *   "AI Coding Summit NYC 2026") with start/end times, location, and URL.
 * - `eventRole` links a person to a group/event with role, title/topic, hook,
 *   and priority (`high` | `medium` | `low` | `unranked`).
 * - `personSource` stores per-field provenance (`high` | `medium` | `low`).
 */
import { defineCollection } from '@tanstack/cms-core/definition'
import type { AccessRule } from '@tanstack/cms-core/definition'

export const INTEREST_OPTIONS = [
  'agent-harness',
  'observability',
  'generative-ui',
  'devtools',
  'open-source',
  'music',
  'guitar',
  'cooking',
  'running',
  'board-games',
  'other',
] as const

export const TIER_OPTIONS = ['tier-1', 'tier-2', 'tier-3', 'unranked'] as const

export const PRIORITY_OPTIONS = ['high', 'medium', 'low', 'unranked'] as const

export const GROUP_KIND_OPTIONS = ['group', 'event'] as const

export const GROUP_COLOR_OPTIONS = [
  'sea',
  'sun',
  'leaf',
  'clay',
  'plum',
  'ink',
] as const

export const ENRICHMENT_STATUS_OPTIONS = [
  'new',
  'enriching',
  'enriched',
  'needs-disambiguation',
  'stale',
] as const

export const INTERACTION_KIND_OPTIONS = [
  'met',
  'talked',
  'call',
  'message',
  'emailed',
  'meeting',
  'panel',
  'intro',
  'other',
] as const

export const CONFIDENCE_OPTIONS = ['high', 'medium', 'low'] as const

const humanOnlyWrite: AccessRule = ({ session }) => {
  if (session.agent) return false
  if (session.role === 'author' || session.role === 'agent-reader') return false
  return true
}

export const person = defineCollection({
  name: 'person',
  label: 'People',
  titleField: 'name',
  imageField: 'photo',
  bodyField: 'notes',
  // Search priority: headline, role, name, aliasesText, notes
  search: { fields: ['headline', 'role', 'name', 'aliasesText', 'notes'] },
  hooks: {
    preValidate: ({ doc }) => {
      const next = { ...doc }
      const rawAliases = Array.isArray(next.aliases) ? next.aliases : []
      const cleaned = rawAliases
        .map((a) => (typeof a === 'string' ? a.trim() : ''))
        .filter(Boolean)
      next.aliases = cleaned
      if (cleaned.length > 0) {
        next.aliasesText = cleaned.join(' · ')
      } else if (typeof next.aliasesText !== 'string') {
        next.aliasesText = ''
      }
      return next
    },
  },
  fields: [
    { name: 'name', label: 'Name', type: 'text', index: true },
    {
      name: 'aliases',
      label: 'Also known as (AKAs)',
      type: 'multiselect',
      required: false,
      description: 'Nicknames, handles, maiden/former names, or stage names.',
    },
    {
      name: 'aliasesText',
      label: 'AKAs (searchable)',
      type: 'text',
      index: true,
      required: false,
    },
    {
      name: 'pronouns',
      label: 'Pronouns',
      type: 'text',
      required: false,
      description: 'e.g. she/her, he/him, they/them.',
    },
    { name: 'photo', label: 'Photo', type: 'image', required: false },
    {
      name: 'headline',
      label: 'What they do',
      type: 'text',
      index: true,
      description:
        'Primary recall key: role + known work or relationship in one line (e.g. "Principal Systems Engineer, Cloudflare — PartyKit founder" or "Leo\'s soccer coach & neighbor on Oak St").',
    },
    {
      name: 'org',
      label: 'Organisation',
      type: 'relation',
      collection: 'organisation',
      many: false,
      facet: true,
      index: true,
      required: false,
    },
    {
      name: 'groups',
      label: 'Groups & events',
      type: 'relation',
      collection: 'group',
      many: true,
      facet: true,
      required: false,
    },
    { name: 'role', label: 'Role', type: 'text', index: true, required: false },
    { name: 'location', label: 'Location', type: 'text', required: false },
    {
      name: 'email',
      label: 'Email (manual only)',
      type: 'text',
      required: false,
      access: { write: humanOnlyWrite },
    },
    {
      name: 'phone',
      label: 'Phone (manual only)',
      type: 'text',
      required: false,
      access: { write: humanOnlyWrite },
    },
    {
      name: 'birthday',
      label: 'Birthday (YYYY-MM-DD or MM-DD)',
      type: 'text',
      required: false,
      access: { write: humanOnlyWrite },
    },
    {
      name: 'address',
      label: 'Address (manual only)',
      type: 'textarea',
      required: false,
      access: { write: humanOnlyWrite },
    },
    {
      name: 'website',
      label: 'Personal site',
      type: 'url',
      required: false,
    },
    { name: 'github', label: 'GitHub', type: 'text', required: false },
    { name: 'linkedin', label: 'LinkedIn', type: 'url', required: false },
    { name: 'bluesky', label: 'Bluesky', type: 'text', required: false },
    {
      name: 'xHandle',
      label: 'X (stored fact only)',
      type: 'text',
      required: false,
      description:
        'Stored handle only when listed on an allowed public profile; never scrape X.',
    },
    {
      name: 'interests',
      label: 'Interests',
      type: 'multiselect',
      facet: true,
      required: false,
      description:
        'Inferred interests must always be proposed at low confidence.',
    },
    {
      name: 'tags',
      label: 'Tags',
      type: 'multiselect',
      facet: true,
      required: false,
    },
    {
      name: 'tier',
      label: 'Priority tier',
      type: 'select',
      options: TIER_OPTIONS,
      facet: true,
      index: true,
      required: false,
    },
    { name: 'notes', label: 'Notes', type: 'markdown', required: false },
    {
      name: 'enrichmentStatus',
      label: 'Enrichment',
      type: 'select',
      options: ENRICHMENT_STATUS_OPTIONS,
      facet: true,
      index: true,
      required: false,
    },
    {
      name: 'enrichedAt',
      label: 'Last enriched',
      type: 'date',
      index: true,
      required: false,
    },
    {
      name: 'lastContactAt',
      label: 'Last contact',
      type: 'date',
      index: true,
      required: false,
    },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const group = defineCollection({
  name: 'group',
  label: 'Groups & Events',
  titleField: 'name',
  summaryField: 'description',
  search: { fields: ['name', 'description', 'location'] },
  fields: [
    { name: 'name', label: 'Name', type: 'text', index: true },
    {
      name: 'kind',
      label: 'Kind',
      type: 'select',
      options: GROUP_KIND_OPTIONS,
      defaultValue: 'group',
      facet: true,
      index: true,
    },
    {
      name: 'description',
      label: 'Description',
      type: 'textarea',
      required: false,
    },
    {
      name: 'color',
      label: 'Badge color',
      type: 'select',
      options: GROUP_COLOR_OPTIONS,
      required: false,
    },
    {
      name: 'startsAt',
      label: 'Starts',
      type: 'datetime',
      index: true,
      required: false,
    },
    {
      name: 'endsAt',
      label: 'Ends',
      type: 'datetime',
      index: true,
      required: false,
    },
    {
      name: 'allDay',
      label: 'All-day event',
      type: 'boolean',
      required: false,
    },
    { name: 'location', label: 'Location', type: 'text', required: false },
    { name: 'url', label: 'URL', type: 'url', required: false },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const eventRole = defineCollection({
  name: 'eventRole',
  label: 'Event Roles & Talks',
  titleField: 'title',
  fields: [
    {
      name: 'person',
      label: 'Person',
      type: 'relation',
      collection: 'person',
      many: false,
      index: true,
    },
    {
      name: 'group',
      label: 'Group / Event',
      type: 'relation',
      collection: 'group',
      many: false,
      index: true,
    },
    {
      name: 'role',
      label: 'Role',
      type: 'text',
      required: false,
      description: 'e.g. speaker, host, panel, attendee, organizer.',
    },
    {
      name: 'title',
      label: 'Talk / session / note title',
      type: 'text',
      required: false,
    },
    {
      name: 'hook',
      label: 'Hook / what to talk about',
      type: 'textarea',
      required: false,
    },
    {
      name: 'priority',
      label: 'Priority',
      type: 'select',
      options: PRIORITY_OPTIONS,
      index: true,
      required: false,
    },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const organisation = defineCollection({
  name: 'organisation',
  label: 'Organisations',
  titleField: 'name',
  search: { fields: ['name', 'whatTheyDo'] },
  fields: [
    { name: 'name', label: 'Name', type: 'text', index: true },
    {
      name: 'whatTheyDo',
      label: 'What they do',
      type: 'textarea',
      required: false,
    },
    { name: 'website', label: 'Website', type: 'url', required: false },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const interaction = defineCollection({
  name: 'interaction',
  label: 'Interactions',
  titleField: 'summary',
  summaryField: 'summary',
  dateField: 'date',
  fields: [
    {
      name: 'person',
      label: 'Person',
      type: 'relation',
      collection: 'person',
      many: false,
      index: true,
    },
    { name: 'date', label: 'Date', type: 'date', index: true },
    {
      name: 'kind',
      label: 'Kind',
      type: 'select',
      options: INTERACTION_KIND_OPTIONS,
      index: true,
    },
    { name: 'summary', label: 'One-line summary', type: 'text' },
    { name: 'followUp', label: 'Follow-up', type: 'textarea', required: false },
    {
      name: 'group',
      label: 'Group / Event',
      type: 'relation',
      collection: 'group',
      many: false,
      required: false,
      index: true,
    },
    {
      name: 'event',
      label: 'Legacy event',
      type: 'relation',
      collection: 'event',
      many: false,
      required: false,
      index: true,
    },
    {
      name: 'loggedBy',
      label: 'Logged by',
      type: 'text',
      required: false,
    },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const event = defineCollection({
  name: 'event',
  label: 'Events (legacy)',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text', index: true },
    { name: 'startsAt', label: 'Starts', type: 'date', index: true },
    { name: 'location', label: 'Location', type: 'text', required: false },
    { name: 'url', label: 'URL', type: 'url', required: false },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const talk = defineCollection({
  name: 'talk',
  label: 'Talks (legacy)',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    {
      name: 'speaker',
      label: 'Speaker',
      type: 'relation',
      collection: 'person',
      many: false,
      index: true,
    },
    {
      name: 'event',
      label: 'Event',
      type: 'relation',
      collection: 'event',
      many: false,
      index: true,
    },
    {
      name: 'hook',
      label: 'Hook for this person',
      type: 'textarea',
      required: false,
    },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const personSource = defineCollection({
  name: 'personSource',
  label: 'Person sources',
  titleField: 'field',
  fields: [
    {
      name: 'person',
      label: 'Person',
      type: 'relation',
      collection: 'person',
      many: false,
      index: true,
    },
    { name: 'field', label: 'Field it supports', type: 'text', index: true },
    { name: 'sourceUrl', label: 'Source URL', type: 'url' },
    { name: 'fetchedAt', label: 'Fetched', type: 'date' },
    {
      name: 'confidence',
      label: 'Confidence',
      type: 'select',
      options: CONFIDENCE_OPTIONS,
      index: true,
    },
    { name: 'note', label: 'Note', type: 'textarea', required: false },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const crmCollections = [
  person,
  group,
  eventRole,
  organisation,
  interaction,
  event,
  talk,
  personSource,
]
