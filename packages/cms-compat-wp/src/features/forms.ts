/**
 * Form submissions — the Contact Form 7 + Flamingo pattern: a public form
 * posts here and the entries become browsable, moderatable documents (the
 * "entries inbox" is the content list, filtered by this collection). Core ships
 * a `form_submissions` skill blueprint; this is a ready-to-use collection plus
 * a public submit op.
 *
 * Definition-safe: `@tanstack/cms-core/definition` subpath only.
 */
import { defineCollection } from '@tanstack/cms-core/definition'

/** Entry states for the inbox. */
export const FORM_STATUSES = ['new', 'read', 'spam', 'archived'] as const
export type FormStatus = (typeof FORM_STATUSES)[number]

/** Default collection name for form submissions. */
export const DEFAULT_FORMS_COLLECTION = 'wp_form_submissions'

/** Build the form-submissions (lead capture) collection. */
export function formSubmissionsCollection(
  config: { name?: string; label?: string } = {},
) {
  return defineCollection({
    name: config.name ?? DEFAULT_FORMS_COLLECTION,
    label: config.label ?? 'Form Submissions',
    titleField: 'title',
    admin: { columns: ['formSlug', 'senderEmail', 'status'] },
    fields: [
      { name: 'title', label: 'Summary', type: 'text', required: true },
      {
        name: 'formSlug',
        label: 'Form',
        type: 'text',
        defaultValue: 'contact-us',
      },
      { name: 'senderName', label: 'Name', type: 'text', defaultValue: '' },
      { name: 'senderEmail', label: 'Email', type: 'email' },
      { name: 'message', label: 'Message', type: 'textarea', defaultValue: '' },
      { name: 'fields', label: 'All Fields', type: 'json' },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: [...FORM_STATUSES],
        defaultValue: 'new',
      },
      { name: 'submittedAt', label: 'Submitted', type: 'datetime' },
    ],
  })
}
