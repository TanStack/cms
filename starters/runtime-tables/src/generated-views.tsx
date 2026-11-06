/**
 * Metadata-generated forms and views for Class #12 (`runtime-tables`).
 *
 * Seam S1 + S6: Uses `@tanstack/cms-ui-react/primitives` (`DocForm`,
 * `columnFields`) to generate forms and table/kanban views dynamically from
 * runtime collection metadata, with zero imports from themed public rendering
 * or bespoke domain views.
 */
import { collections } from '@tanstack/cms-core'
import { DocForm, columnFields } from '@tanstack/cms-ui-react/primitives'
import type { Collection, Doc } from '@tanstack/cms-core'

/**
 * A form for one row of a runtime table, generated from the approved
 * collection. `onSubmit` receives only the fields the user changed.
 */
export function GeneratedRuntimeForm({
  collection,
  value,
  onSubmit,
}: {
  /** The runtime table's collection name. */
  collection: string
  /** The stored row; omit it for a new row. */
  value?: Doc
  onSubmit: (patch: Doc, doc: Doc) => void | Promise<void>
}) {
  const label = collections()[collection]?.label ?? collection
  return (
    <DocForm
      collection={collection}
      defaultValue={value}
      aria-label={`Generated form for ${label}`}
      onSubmit={(patch, { doc }) => onSubmit(patch, doc)}
    >
      {({ submitting }) => (
        <button type="submit" disabled={submitting}>
          Save
        </button>
      )}
    </DocForm>
  )
}

export function GeneratedRuntimeTableView({
  collection,
  rows,
}: {
  collection: Collection
  rows: Array<{ id: string; doc: Doc }>
}) {
  const cols = [
    ...collection.fields.filter((f) => f.name === collection.titleField),
    ...columnFields(collection.name),
  ]
  return (
    <table aria-label={`Generated table for ${collection.label}`}>
      <thead>
        <tr>
          {cols.map((col) => (
            <th key={col.name}>{col.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            {cols.map((col) => (
              <td key={col.name}>{String(row.doc[col.name] ?? '')}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
