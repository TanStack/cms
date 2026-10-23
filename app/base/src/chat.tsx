import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { AgentChat, useCmsAuth } from '@tanstack/cms-ui-react'
import { callOp } from '@tanstack/cms-api/start'
import type { CmsToolResult } from '@tanstack/cms-core'
import type { AgentChatControls } from '@tanstack/cms-ui-react'
import type { CollectionDefinition, SchemaPreview } from './schema-registry'

type Proposal = {
  schemaDraft: {
    name: string
    draftVersion: number
    definition: CollectionDefinition
  }
  preview: SchemaPreview
}
export function BaseChat() {
  const auth = useCmsAuth()
  return (
    <AgentChat
      suggestions={
        auth.isAdmin
          ? [
              'Create a recipe collection with ingredient objects, a food image URL, and Markdown instructions.',
              'Show my low-stock inventory.',
              'Which products had the most sales?',
            ]
          : ['What collections can I read?', 'Show my low-stock inventory.']
      }
      renderToolResult={(tool: CmsToolResult, controls) => {
        if (tool.name !== 'baseProposeCollection' || tool.status !== 'success')
          return undefined
        return (
          <CollectionProposal
            proposal={tool.result as unknown as Proposal}
            controls={controls}
          />
        )
      }}
    />
  )
}
function CollectionProposal({
  proposal,
  controls,
}: {
  proposal: Proposal
  controls: AgentChatControls
}) {
  const auth = useCmsAuth()
  const router = useRouter()
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { schemaDraft: draft, preview } = proposal
  async function approve() {
    setBusy(true)
    setError('')
    try {
      await callOp({
        data: {
          name: 'basePublishSchemaDraft',
          input: { name: draft.name, draftVersion: draft.draftVersion },
        },
      })
      setApproved(true)
      controls.appendMessage(
        `Approved collection ${draft.name}. Its schema is now available. You can ask me to add records.`,
      )
      await router.invalidate()
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Unable to approve this collection.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="cms-chat-tool" aria-label="Collection proposal">
      <h3>{draft.definition.label}</h3>
      <p>
        {preview.baseVersion
          ? 'Add fields to the existing collection.'
          : 'Create a new collection.'}{' '}
        {preview.documents} existing records checked.
      </p>
      <ul>
        {draft.definition.fields
          .filter((field) => field.name !== 'published')
          .map((field) => (
            <li key={field.name}>
              {field.label} · {field.type}
              {field.fields?.length
                ? ` (${field.fields.map((child) => child.label).join(', ')})`
                : ''}
            </li>
          ))}
      </ul>
      {preview.errors.map((message) => (
        <p key={message} role="alert">
          {message}
        </p>
      ))}
      <details>
        <summary>Inspect schema changes</summary>
        <pre>
          {JSON.stringify(
            { changes: preview.changes, definition: draft.definition },
            null,
            2,
          )}
        </pre>
      </details>
      {approved ? (
        <p role="status">Collection approved.</p>
      ) : (
        <button
          disabled={!auth.isAdmin || !preview.canPublish || busy}
          onClick={() => void approve()}
        >
          Approve collection
        </button>
      )}{' '}
      <a href="/collections">Open Collections</a>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
