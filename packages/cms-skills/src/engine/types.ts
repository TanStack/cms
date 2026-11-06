import type {
  DataField,
  InterfaceDefinition,
  JsonValue,
} from '@tanstack/cms-core'

export interface CollectionBlueprint {
  name: string
  label: string
  titleField: string
  /** Content roles, copied onto the installed collection. */
  imageField?: string
  summaryField?: string
  bylineField?: string
  bodyField?: string
  dateField?: string
  description?: string
  fields: Array<DataField>
}

export interface FieldMixinBlueprint {
  name: string
  targetCollections: 'public' | Array<string>
  field: DataField
}

export interface EventSubscriptionBlueprint {
  id: string
  on:
    | 'document.created'
    | 'document.updated'
    | 'document.published'
    | 'document.unpublished'
    | 'document.deleted'
    | 'cron'
  collection?: string
  schedule?: string
  description: string
  handlerTemplate: string
}

export interface ScheduleBlueprint {
  id: string
  title: string
  kind: 'page' | 'report'
  mode: 'live' | 'snapshot'
  cron?: string
  definition: InterfaceDefinition
}

export interface BlockBlueprint {
  name: string
  label: string
  description?: string
  fields: Array<DataField>
  componentTemplate: string
}

export interface RouteBlueprint {
  path: string
  description: string
  template: string
}

export interface SearchFacetBlueprint {
  searchableFields: Array<string>
  facetTypes: Array<'select' | 'multiselect' | 'number' | 'boolean'>
  enableAiSearch: boolean
}

export interface CmsSkillManifest {
  id: string
  slug: string
  version: string
  replacesWpPlugins: Array<string>
  description: string
  collections: Array<CollectionBlueprint>
  fieldMixins?: Array<FieldMixinBlueprint>
  events: Array<EventSubscriptionBlueprint>
  schedules?: Array<ScheduleBlueprint>
  agentTools: Array<string>
  uiBlocks?: Array<BlockBlueprint>
  routes?: Array<RouteBlueprint>
  searchConfig?: SearchFacetBlueprint
  skillMarkdown: string
}

export interface ApplySkillToBaseOptions {
  /** Override primary collection name (e.g. "catering_leads" instead of "form_submissions"). */
  collectionName?: string
  /** Collection label override. */
  collectionLabel?: string
  /** Target page id to stage an embedded block (e.g. "contact"). */
  targetPageId?: string
  /** Form slug for formEmbed block. */
  formSlug?: string
  /** Actor attribution for review queue and schema drafts. */
  actor?: string
  /** Existing collection definitions in Base for additive mixin proposals. */
  existingCollections?: ReadonlyArray<CollectionBlueprint>
  /** Optional custom callback to persist a schema draft in Base's registry. */
  saveSchemaDraft?: (draft: {
    definition: CollectionBlueprint
    expectedVersion: number
    expectedDraftVersion: number
  }) => Promise<{
    name: string
    version: number
    draftVersion: number
  }>
  /** Optional custom callback to stage a document write into the review queue. */
  stageWrite?: (input: {
    collection: string
    docId: string
    type: 'create' | 'update'
    doc: Record<string, JsonValue>
    instruction: string
  }) => Promise<{ id: string; version: number }>
}

export interface SkillSchemaProposal {
  collection: string
  action: 'create-collection' | 'add-fields'
  definition: CollectionBlueprint
  addedFields: Array<string>
  draftVersion?: number
}

export interface SkillInterfaceProposal {
  id: string
  title: string
  kind: 'page' | 'report'
  mode: 'live' | 'snapshot'
  cron: string | null
  pendingId?: string
  definition: InterfaceDefinition
}

export interface SkillRecordProposal {
  collection: string
  docId: string
  type: 'create' | 'update'
  instruction: string
  pendingId?: string
  doc: Record<string, JsonValue>
}

export interface ApplySkillToBaseResult {
  skillId: string
  skillSlug: string
  status: 'staged_for_review'
  summary: string
  schemaProposals: Array<SkillSchemaProposal>
  interfaceProposals: Array<SkillInterfaceProposal>
  recordProposals: Array<SkillRecordProposal>
  eventsRegistered: Array<string>
  agentToolsExposed: Array<string>
}

export interface ApplySkillToCodeOptions {
  collectionName?: string
  dryRun?: boolean
}

export interface ApplySkillToCodeResult {
  skillId: string
  skillSlug: string
  filesWritten: Array<string>
  /**
   * The skill's collections were added to the content model:
   * `cms.definition.ts`, or `cms.config.ts` in a one-file app.
   */
  cmsConfigUpdated: boolean
  operationsUpdated: boolean
  blockComponentsWritten: Array<string>
}
