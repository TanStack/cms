/**
 * Data model for the Agentic Personal CRM (§3 of the v2 spec).
 *
 * Design principles encoded in the schema:
 * - `headline` ("What they do") is first-class and leads every search & card.
 * - Deliberately NO `email` or `phone` fields on `person` (§2.4).
 * - `personSource` stores per-field provenance (`high` | `medium` | `low`),
 *   so every enriched claim has a queryable, reviewable source URL.
 * - `xHandle` is a stored fact only (sourced from allowed public pages),
 *   never a sourcing channel.
 */
import { defineCollection } from '@tanstack/cms-core'

export const INTEREST_OPTIONS = [
  'agent-harness',
  'observability',
  'generative-ui',
  'devtools',
  'open-source',
  'music',
  'guitar',
  'other',
] as const

export const TAG_OPTIONS = [
  'summit-2026',
  'tier-1',
  'tier-2',
  'tier-3',
  'already-met',
  'co-panelist',
  'partnership',
  'follow-up',
] as const

export const TIER_OPTIONS = [
  'tier-1',
  'tier-2',
  'tier-3',
  'unranked',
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
  'emailed',
  'talked',
  'panel',
  'call',
  'intro',
] as const

export const CONFIDENCE_OPTIONS = ['high', 'medium', 'low'] as const

export const person = defineCollection({
  name: 'person',
  label: 'People',
  titleField: 'name',
  // Search priority per §6: headline, role, name, notes
  search: { fields: ['headline', 'role', 'name', 'notes'] },
  fields: [
    { name: 'name', label: 'Name', type: 'text', index: true },
    { name: 'photo', label: 'Photo', type: 'image', required: false },
    {
      name: 'headline',
      label: 'What they do',
      type: 'text',
      index: true,
      description:
        'Primary recall key: role + known work in one line (e.g. "Principal Systems Engineer, Cloudflare — PartyKit founder, agent state").',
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
    { name: 'role', label: 'Role', type: 'text', index: true, required: false },
    { name: 'location', label: 'Location', type: 'text', required: false },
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
      options: INTEREST_OPTIONS,
      facet: true,
      required: false,
      description:
        'Inferred interests must always be proposed at low confidence.',
    },
    {
      name: 'tags',
      label: 'Tags',
      type: 'multiselect',
      options: TAG_OPTIONS,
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
      name: 'event',
      label: 'Event',
      type: 'relation',
      collection: 'event',
      many: false,
      required: false,
      index: true,
    },
    { name: 'published', label: 'Active', type: 'boolean' },
  ],
})

export const event = defineCollection({
  name: 'event',
  label: 'Events',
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
  label: 'Talks',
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
      label: "Jack's hook for this person",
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

export const crmCollections = {
  person,
  organisation,
  interaction,
  event,
  talk,
  personSource,
}
