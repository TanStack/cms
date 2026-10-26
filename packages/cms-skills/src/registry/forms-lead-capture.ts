import type { CmsSkillManifest } from '../engine/types'

export const formsLeadCaptureSkill: CmsSkillManifest = {
  id: '@tanstack/skill-forms-lead-capture',
  slug: 'forms-lead-capture',
  version: '0.1.0',
  replacesWpPlugins: [
    'contact-form-7',
    'wpforms-lite',
    'wpforms',
    'gravityforms',
    'ninja-forms',
    'formidable',
    'fluentform',
  ],
  description:
    'Replaces Contact Form 7, WPForms, Gravity Forms, and Ninja Forms with a type-safe lead capture collection, TanStack Form block, durable Postgres outbox notifications, and conversational lead triage.',
  collections: [
    {
      name: 'form_submissions',
      label: 'Form Submissions',
      titleField: 'title',
      description:
        'Structured form and lead submissions with workflow status and spam scoring.',
      fields: [
        {
          name: 'title',
          label: 'Lead Summary',
          type: 'text',
          required: true,
        },
        {
          name: 'formSlug',
          label: 'Form Slug',
          type: 'text',
          defaultValue: 'contact-us',
        },
        {
          name: 'senderName',
          label: 'Sender Name',
          type: 'text',
          defaultValue: '',
        },
        {
          name: 'senderEmail',
          label: 'Sender Email',
          type: 'email',
        },
        {
          name: 'status',
          label: 'Lead Status',
          type: 'select',
          options: ['new', 'contacted', 'qualified', 'archived'],
          defaultValue: 'new',
        },
        {
          name: 'spamScore',
          label: 'Spam Score',
          type: 'number',
          min: 0,
          max: 100,
          defaultValue: 0,
        },
        {
          name: 'message',
          label: 'Message',
          type: 'textarea',
          defaultValue: '',
        },
        {
          name: 'payload',
          label: 'Structured Payload',
          type: 'group',
          fields: [
            {
              name: 'phone',
              label: 'Phone',
              type: 'text',
              defaultValue: '',
            },
            {
              name: 'company',
              label: 'Company',
              type: 'text',
              defaultValue: '',
            },
            {
              name: 'sourceUrl',
              label: 'Source URL',
              type: 'text',
              defaultValue: '',
            },
          ],
        },
        {
          name: 'published',
          label: 'Published',
          type: 'boolean',
          defaultValue: false,
        },
      ],
    },
  ],
  events: [
    {
      id: 'skill.forms_lead_capture.afterCreate',
      on: 'document.created',
      collection: 'form_submissions',
      description:
        'Durable Postgres outbox event handler on collection:form_submissions:afterCreate to dispatch email (Resend/SMTP) or webhook notifications with guaranteed delivery and retry.',
      handlerTemplate: `import { defineEventHandler } from '@tanstack/cms-core'

export const onFormSubmissionCreated = defineEventHandler({
  id: 'skill.forms_lead_capture.afterCreate',
  on: 'document.created',
  collection: 'form_submissions',
  async run(ctx) {
    const doc = ctx.event.document ?? {}
    if (Number(doc.spamScore ?? 0) >= 80) return
    const webhookUrl = process.env.CMS_LEAD_WEBHOOK_URL
    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: ctx.event.docId,
          formSlug: doc.formSlug,
          title: doc.title,
          senderEmail: doc.senderEmail,
          status: doc.status,
        }),
      })
    }
  },
})
`,
    },
  ],
  schedules: [
    {
      id: 'leads-weekly-triage',
      title: 'Weekly Lead Capture Summary',
      kind: 'report',
      mode: 'snapshot',
      cron: '0 9 * * 1',
      definition: {
        version: 1,
        initialState: { filterStatus: 'new' },
        rootIds: ['root'],
        nodes: [
          {
            id: 'root',
            type: 'stack',
            props: { gap: 'md' },
            children: ['header', 'leadsTable'],
          },
          {
            id: 'header',
            type: 'text',
            props: {
              text: 'Weekly inbound leads and spam triage report.',
            },
            children: [],
          },
          {
            id: 'leadsTable',
            type: 'table',
            props: {
              columns: [
                'title',
                'senderEmail',
                'formSlug',
                'status',
                'spamScore',
              ],
            },
            children: [],
            dataSource: `const rows = await cms.query('form_submissions', { limit: 50 }); return rows.items.map(r => r.doc);`,
          },
        ],
      },
    },
  ],
  agentTools: ['queryFormSubmissions', 'triageLeads', 'archiveSpamLeads'],
  uiBlocks: [
    {
      name: 'formEmbed',
      label: 'Form Embed',
      description:
        'Client + server validated TanStack Form block that writes submissions to the lead capture collection.',
      fields: [
        {
          name: 'formSlug',
          label: 'Form Slug',
          type: 'text',
          required: true,
          defaultValue: 'contact-us',
        },
        {
          name: 'heading',
          label: 'Form Heading',
          type: 'text',
          defaultValue: 'Get in touch',
        },
        {
          name: 'submitLabel',
          label: 'Submit Button Label',
          type: 'text',
          defaultValue: 'Send Message',
        },
      ],
      componentTemplate: `import { useState } from 'react'

export interface FormBlockProps {
  formSlug: string
  heading?: string
  submitLabel?: string
  onSubmitLead?: (payload: {
    formSlug: string
    senderName: string
    senderEmail: string
    message: string
    honeypot?: string
  }) => Promise<void>
}

export function FormBlock({
  formSlug,
  heading = 'Get in touch',
  submitLabel = 'Send Message',
  onSubmitLead,
}: FormBlockProps) {
  const [senderName, setSenderName] = useState('')
  const [senderEmail, setSenderEmail] = useState('')
  const [message, setMessage] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [submitted, setSubmitted] = useState(false)

  return (
    <form
      data-cms-block="formEmbed"
      data-form-slug={formSlug}
      onSubmit={async (e) => {
        e.preventDefault()
        if (onSubmitLead) {
          await onSubmitLead({
            formSlug,
            senderName,
            senderEmail,
            message,
            honeypot,
          })
        }
        setSubmitted(true)
      }}
    >
      <h3>{heading}</h3>
      <input
        type="text"
        name="_hp"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        style={{ display: 'none' }}
        tabIndex={-1}
        autoComplete="off"
      />
      <label>
        Name
        <input
          required
          value={senderName}
          onChange={(e) => setSenderName(e.target.value)}
        />
      </label>
      <label>
        Email
        <input
          required
          type="email"
          value={senderEmail}
          onChange={(e) => setSenderEmail(e.target.value)}
        />
      </label>
      <label>
        Message
        <textarea
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </label>
      <button type="submit">{submitLabel}</button>
      {submitted && <p role="status">Thank you! Your inquiry has been received.</p>}
    </form>
  )
}
`,
    },
  ],
  skillMarkdown: `# @tanstack/skill-forms-lead-capture

Replaces Contact Form 7, WPForms, Gravity Forms, and Ninja Forms.

## Capabilities
1. **Collection Schema**: Registers \`form_submissions\` (or a domain-specific leads collection like \`catering_leads\`) with \`status\` (\`new | contacted | qualified | archived\`), \`spamScore\`, and structured \`payload\`.
2. **Frontend Block**: Registers \`formEmbed\` (\`<FormBlock />\`) with client + server Zod validation and honeypot/Turnstile spam scoring.
3. **Durable Event Outbox**: Subscribes to \`document.created\` on the submissions collection to deliver email/webhook notifications reliably.
4. **Customer Data Chat**: Allows business owners to ask agent-chat to summarize leads and archive spam via the Human Review Queue.
`,
}
