import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  approve,
  stageWrite,
  systemContext,
  listAs,
} from '@tanstack/cms-core/server'
import type { CmsConfig, Collection, Field } from '@tanstack/cms-core'

export interface RuntimeFieldSpec {
  name: string
  label: string
  type: 'text' | 'number' | 'boolean' | 'select' | 'date'
  options?: Array<string>
}

const schemaDefinitionCollection = defineCollection({
  name: 'schemaDefinition',
  label: 'Runtime Table Schemas',
  titleField: 'label',
  fields: [
    { name: 'tableName', label: 'Table Name', type: 'text', required: true },
    { name: 'label', label: 'Table Label', type: 'text', required: true },
    {
      name: 'prompt',
      label: 'Plain-Language Description',
      type: 'textarea',
    },
    {
      name: 'fieldsJson',
      label: 'Fields JSON',
      type: 'textarea',
      required: true,
    },
  ],
})

const defaultAuth: NonNullable<CmsConfig['auth']> = {
  getUser: ({ request }) => {
    const role = request.headers.get('x-cms-role') ?? 'admin'
    return { id: `user-${role}`, name: role, role }
  },
}

let activeDataDir: string | undefined

function parseRuntimeFields(fieldsJson: string): Array<Field> {
  const parsed = JSON.parse(fieldsJson) as Array<RuntimeFieldSpec>
  return parsed.map((spec): Field => {
    if (spec.type === 'select') {
      return {
        name: spec.name,
        label: spec.label,
        type: 'select',
        options: spec.options ?? ['todo', 'in-progress', 'done'],
      }
    }
    return {
      name: spec.name,
      label: spec.label,
      type: spec.type,
    }
  })
}

export function registerRuntimeTablesCms(
  options: {
    dataDir?: string
    dynamicCollections?: ReadonlyArray<Collection>
  } = {},
) {
  if (options.dataDir) activeDataDir = options.dataDir
  return defineCms({
    storage: createPgliteStorage,
    ...(activeDataDir ? { dataDir: activeDataDir } : {}),
    collections: [
      schemaDefinitionCollection,
      ...(options.dynamicCollections ?? []),
    ],
    blockTypes: [],
    auth: defaultAuth,
  })
}

/**
 * Propose a runtime table or field addition in plain language.
 * Enters Governance via `stageWrite` (Seam S3) — never mutates the live
 * schema until approved in Review.
 */
export async function proposeRuntimeTableChange(input: {
  tableName: string
  label: string
  prompt: string
  fields: Array<RuntimeFieldSpec>
  actor: string
}) {
  return stageWrite({
    collection: 'schemaDefinition',
    docId: input.tableName,
    type: 'create',
    doc: {
      tableName: input.tableName,
      label: input.label,
      prompt: input.prompt,
      fieldsJson: JSON.stringify(input.fields),
      published: true,
    },
    actor: input.actor,
    instruction: input.prompt,
  })
}

/**
 * Approve a staged schema change and propagate the runtime table definition
 * into the active CMS schema so API, MCP, admin forms, and search see it
 * immediately (Seam S2 + S3).
 */
export async function approveRuntimeTableChange(
  pendingId: string,
  _reviewer?: string,
) {
  await approve(pendingId)
  return syncRuntimeTablesFromStore()
}

const APPROVED_DEFINITIONS = systemContext(
  'runtime tables: the approved schema definitions',
  { mode: 'live' },
)

export async function syncRuntimeTablesFromStore() {
  const { items } = await listAs(APPROVED_DEFINITIONS, {
    collection: 'schemaDefinition',
    limit: 100,
  })
  // Keyed by table name so a later schema document replaces an earlier one.
  const dynamicCollections = new Map<string, Collection>()
  for (const item of items) {
    const tableName = String(item.doc.tableName ?? item.id)
    const label = String(item.doc.label ?? tableName)
    const fields = parseRuntimeFields(String(item.doc.fieldsJson ?? '[]'))
    const titleField = fields[0]?.name ?? 'title'
    dynamicCollections.set(
      tableName,
      defineCollection({
        name: tableName,
        label,
        titleField,
        fields,
      }),
    )
  }
  return registerRuntimeTablesCms({
    dynamicCollections: [...dynamicCollections.values()],
  })
}
