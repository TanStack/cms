/**
 * The public form-submit op: a visitor posts a form and it becomes a `new`
 * entry in the submissions collection. Runtime-only.
 */
import { z } from 'zod'
import { defineOp } from '@tanstack/cms-core'
import { commitDocument } from '@tanstack/cms-core/server'
import { DEFAULT_FORMS_COLLECTION } from './forms.ts'

export const SUBMIT_FORM_OP = 'compatWpSubmitForm'

const submitFormInput = z.object({
  formSlug: z.string().max(120).optional(),
  name: z.string().max(200).optional(),
  email: z.string().email().optional(),
  message: z.string().max(10000).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
})

/** A one-line summary for the entry title (name and/or email). */
export function submissionTitle(name?: string, email?: string): string {
  if (name && email) return `${name} <${email}>`
  return name || email || 'Form submission'
}

/** Public: accept a form submission into the inbox collection. */
export const submitFormOp = defineOp({
  name: SUBMIT_FORM_OP,
  method: 'POST',
  access: 'public',
  description: 'Submit a form. Stored as a new entry for the inbox.',
  input: submitFormInput,
  run: async (input) => {
    const id = `wpf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    await commitDocument(DEFAULT_FORMS_COLLECTION, id, {
      title: submissionTitle(input.name, input.email),
      formSlug: input.formSlug ?? 'contact-us',
      senderName: input.name ?? '',
      senderEmail: input.email ?? '',
      message: input.message ?? '',
      fields: input.fields ?? {},
      status: 'new',
      submittedAt: new Date().toISOString(),
    })
    return { ok: true, id }
  },
})

export const formOps = [submitFormOp]
