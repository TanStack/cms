/**
 * Metadata-generated forms and views for Class #12 (`runtime-tables`).
 *
 * Seam S1 + S6: Uses `@tanstack/cms-ui-react/primitives` (`FieldInput`,
 * `columnFields`) to generate forms and table/kanban views dynamically from
 * runtime collection metadata, with zero imports from themed public rendering
 * or bespoke domain views.
 */
import { FieldInput, columnFields } from '@tanstack/cms-ui-react/primitives'
import type { Collection, Doc } from '@tanstack/cms-core'

export function GeneratedRuntimeForm({
  collection,
  values,
  onChange,
}: {
  collection: Collection
  values: Doc
  onChange: (field: string, value: unknown) => void
}) {
  return (
    <form aria-label={`Generated form for ${collection.label}`}>
      {collection.fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={values[field.name] ?? ''}
          changed={false}
          onChange={(val) => onChange(field.name, val)}
        />
      ))}
    </form>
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
