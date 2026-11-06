import { isBuiltInFieldType } from '@tanstack/cms-core'
import type { ComponentType } from 'react'
import type { Block, FieldCellProps, FieldInputProps } from '@tanstack/cms-core'

/** Props a block renderer receives. */
export interface BlockRendererProps {
  block: Block
  /** Set when the block is editable in place: call it with the clicked field's name. */
  onSelectField?: (fieldName: string) => void
}

/** A custom field type's admin input and list cell. */
export interface FieldTypeRenderers {
  /** Admin editor input. Without one, the admin shows a JSON editor. */
  input?: ComponentType<FieldInputProps>
  /** Admin list cell. Without one, the value is shown as text, and the field isn't offered as a list column. */
  cell?: ComponentType<FieldCellProps>
}

/**
 * The React renderers an app binds to its data model. The model
 * (`cms.definition.ts`, `blockTypes`, `fieldTypes`) stays framework-free;
 * this module holds the components.
 */
export interface CmsRenderers {
  /**
   * Block renderers keyed by block `_type`. They win over the built-in
   * renderers (`hero`, `richText`, `image`, `cta`, `callout`, `code`,
   * `columns`, `embed`); a type with no renderer gets the generic field view.
   */
  blocks?: { readonly [type: string]: ComponentType<BlockRendererProps> }
  /** Per-field admin inputs, keyed by the name a field's `input` gives. */
  inputs?: { readonly [name: string]: ComponentType<FieldInputProps> }
  /** Admin input and list cell of each custom field type (`defineFieldType`), keyed by its name. */
  fieldTypes?: { readonly [type: string]: FieldTypeRenderers }
}

const RENDERER_KEYS = new Set(['blocks', 'inputs', 'fieldTypes'])

const isComponent = (v: unknown) =>
  typeof v === 'function' || (typeof v === 'object' && v !== null)

function checkMap(
  map: unknown,
  key: string,
  where: string,
  check: (name: string, value: unknown) => void,
): void {
  if (map === undefined) return
  if (typeof map !== 'object' || map === null || Array.isArray(map)) {
    throw new TypeError(`${where}: \`${key}\` must be an object keyed by name.`)
  }
  for (const [name, value] of Object.entries(map)) check(name, value)
}

function checkRenderers(renderers: unknown, where: string): CmsRenderers {
  if (
    typeof renderers !== 'object' ||
    renderers === null ||
    Array.isArray(renderers)
  ) {
    throw new TypeError(`${where}: renderers must be an object.`)
  }
  for (const key of Object.keys(renderers)) {
    if (!RENDERER_KEYS.has(key)) {
      throw new TypeError(
        `${where}: unknown key \`${key}\`. Renderers take: ${[...RENDERER_KEYS].join(', ')}.`,
      )
    }
  }
  const { blocks, inputs, fieldTypes } = renderers as Record<string, unknown>
  for (const [key, map] of [
    ['blocks', blocks],
    ['inputs', inputs],
  ] as const) {
    checkMap(map, key, where, (name, component) => {
      if (!isComponent(component)) {
        throw new TypeError(
          `${where}: \`${key}.${name}\` must be a React component.`,
        )
      }
    })
  }
  checkMap(fieldTypes, 'fieldTypes', where, (name, entry) => {
    if (isBuiltInFieldType(name)) {
      throw new TypeError(
        `${where}: \`fieldTypes.${name}\`: "${name}" is a built-in field type. ` +
          "Give one field its own input with `input: '<name>'` and `inputs`.",
      )
    }
    if (typeof entry !== 'object' || entry === null) {
      throw new TypeError(
        `${where}: \`fieldTypes.${name}\` must be \`{ input?, cell? }\`.`,
      )
    }
    for (const [part, component] of Object.entries(entry)) {
      if ((part !== 'input' && part !== 'cell') || !isComponent(component)) {
        throw new TypeError(
          `${where}: \`fieldTypes.${name}\` takes React components as \`input\` and \`cell\`; got \`${part}\`.`,
        )
      }
    }
  })
  return renderers as CmsRenderers
}

/**
 * Declare the app's renderers. Export the result as `renderers` from a
 * module (e.g. `src/cms.renderers.tsx`) and pass its path to
 * `createRoutes(definition, { renderers })` so the CMS's own routes use it.
 * In your own routes, pass it to `BlocksView`, `FieldInput`, or
 * `CollectionSection` as the `renderers` prop.
 *
 * @example
 * ```tsx
 * // src/cms.renderers.tsx
 * import { defineRenderers } from '@tanstack/cms-ui-react'
 *
 * export const renderers = defineRenderers({
 *   blocks: { quote: ({ block }) => <blockquote>{String(block.text)}</blockquote> },
 *   fieldTypes: { rating: { input: RatingInput, cell: RatingCell } },
 * })
 * ```
 */
export function defineRenderers(renderers: CmsRenderers): CmsRenderers {
  return checkRenderers(renderers, 'defineRenderers')
}

const NONE: CmsRenderers = Object.freeze({})
let bound: CmsRenderers = NONE

/**
 * Bind the renderers module `createRoutes(definition, { renderers })` names.
 * `tanstackCms()` calls this from the CMS routes; apps don't.
 */
export function bindRenderers(renderers: unknown): void {
  bound = checkRenderers(renderers, 'createRoutes renderers module')
}

/** The renderers bound for the CMS routes, or none. */
export function boundRenderers(): CmsRenderers {
  return bound
}

/** `map[key]`, own properties only, so a name like `constructor` finds nothing. */
export function own<T>(
  map: { readonly [key: string]: T } | undefined,
  key: string,
): T | undefined {
  return map && Object.hasOwn(map, key) ? map[key] : undefined
}

const warned = new Set<string>()

/**
 * The admin input for `field`: its named `input` from the prop or the bound
 * module, else its custom type's input, the same way. `undefined` means the
 * built-in control (or the JSON editor for a custom type).
 */
export function fieldInputFor(
  field: { name: string; type: string; input?: string },
  renderers?: CmsRenderers,
): ComponentType<FieldInputProps> | undefined {
  if (field.input !== undefined) {
    const named =
      own(renderers?.inputs, field.input) ?? own(bound.inputs, field.input)
    if (named) return named
    if (!warned.has(field.input)) {
      warned.add(field.input)
      console.warn(
        `[tanstack-cms] Field "${field.name}" names input "${field.input}", ` +
          'but no renderers bind it; using the field type input. Add it to ' +
          '`defineRenderers({ inputs })`.',
      )
    }
  }
  return fieldTypeRenderers(field.type, renderers)?.input
}

/** A custom field type's list cell from the prop or the bound module. */
export function fieldCellFor(
  type: string,
  renderers?: CmsRenderers,
): ComponentType<FieldCellProps> | undefined {
  return fieldTypeRenderers(type, renderers)?.cell
}

function fieldTypeRenderers(
  type: string,
  renderers: CmsRenderers | undefined,
): FieldTypeRenderers | undefined {
  if (isBuiltInFieldType(type)) return undefined
  const fromProp = own(renderers?.fieldTypes, type)
  const fromBound = own(bound.fieldTypes, type)
  if (!fromProp) return fromBound
  if (!fromBound) return fromProp
  return {
    input: fromProp.input ?? fromBound.input,
    cell: fromProp.cell ?? fromBound.cell,
  }
}
