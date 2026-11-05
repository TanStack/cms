/**
 * Bespoke domain views for Class #10 (`contact-cards`).
 *
 * Seam S1 + S6: Built importing ONLY `@tanstack/cms-ui-react/primitives` primitives
 * (`AdminShell`, `FieldInput`, `Diff`, `CommentsPanel`). Never imports public
 * theme components (`SiteShell`, `BlocksView`) or private internal modules.
 */
import {
  AdminShell,
  CommentsPanel,
  Diff,
  FieldInput,
} from '@tanstack/cms-ui-react/primitives'
import type { Collection, Doc } from '@tanstack/cms-core'

export interface PersonCardItem {
  id: string
  name: string
  whatTheyDo: string
  specialty: string
  organization?: string
}

export interface TimelineInteraction {
  id: string
  personId: string
  summary: string
  occurredAt: string
}

export function PersonCardView({
  people,
  activeSpecialty,
  personCollection,
  draftPerson,
  onDraftChange,
}: {
  people: Array<PersonCardItem>
  activeSpecialty?: string
  personCollection: Collection
  draftPerson: Doc
  onDraftChange: (field: string, value: unknown) => void
}) {
  const visible = activeSpecialty
    ? people.filter((p) => p.specialty === activeSpecialty)
    : people
  return (
    <section aria-label="Contact Cards">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {visible.map((p) => (
          <article key={p.id} className="rounded border p-4">
            <h3 className="font-semibold">{p.name}</h3>
            <p className="text-sm">{p.whatTheyDo}</p>
            <span className="text-xs uppercase">{p.specialty}</span>
          </article>
        ))}
      </div>
      <div className="mt-6">
        {personCollection.fields.map((field) => (
          <FieldInput
            key={field.name}
            field={field}
            value={draftPerson[field.name] ?? ''}
            changed={false}
            onChange={(val) => onDraftChange(field.name, val)}
          />
        ))}
      </div>
    </section>
  )
}

export function RelationshipTimelineView({
  interactions,
}: {
  interactions: Array<TimelineInteraction>
}) {
  return (
    <ol aria-label="Interaction Timeline" className="space-y-3 border-l pl-4">
      {interactions.map((item) => (
        <li key={item.id}>
          <time className="text-xs">{item.occurredAt}</time>
          <p className="text-sm font-medium">{item.summary}</p>
        </li>
      ))}
    </ol>
  )
}

export function ContactCardsReviewScreen({
  personCollection,
  docId,
  current,
  proposed,
  onApprove,
  onReject,
}: {
  personCollection: Collection
  docId: string
  current: Doc
  proposed: Doc
  onApprove: () => void
  onReject: () => void
}) {
  return (
    <AdminShell>
      <Diff
        collection={personCollection.name}
        current={current}
        proposed={proposed}
        onApprove={onApprove}
        onReject={onReject}
      />
      <CommentsPanel collection={personCollection.name} id={docId} />
    </AdminShell>
  )
}
