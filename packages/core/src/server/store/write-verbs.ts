/**
 * The canonical write verbs, `saveAs` and `actAs`. Their bags are the
 * registry's (`saveInput`, `actInput` in `../../ops`). Every write is an
 * action of the document's state strategy: `save` is the `edit`, `draft` or
 * `submit` the writer's rights choose, and `act` runs any other action the
 * strategy offers. Both return where the document stands and what the
 * writer can do next.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import { actorOf } from '../../document-state'
import { canAccessCollection } from '../../lib/access'
import { actInput, saveInput, validateWithStandardSchema } from '../../ops'
import { protectWrite } from '../access'
import {
  assertReadable,
  bypassesRules,
  redactFor,
  systemContext,
  withMode,
} from '../access-context'
import { assertCollectionAccess } from '../auth'
import {
  actOnDocument,
  availableDocumentActions,
  documentWriteState,
} from './document-state'
import { requireWritableCollection } from './internal'
import { readDocumentAs, readDocumentWithPendingAs } from './read'
import { saveDraft, submitWrite } from './review'
import { commitDocument } from './write'
import type { ActOptions, ActResult, SaveOptions, WriteResult } from '../../ops'
import type { Doc } from '../../schema'
import type { AccessContext } from '../access-context'
import type { IncomingChange, StrategyOutcome } from './document-state'
import type { Pending } from './internal'

/** The verbs read their targets whole; the caller's access is checked by the verb. */
const WRITE_VERB_READ = systemContext('write verb: checked by the verb')

/** Actions that carry a document: `save` runs them, `act` doesn't. */
const CHANGE_CARRYING_ACTIONS = new Set(['edit', 'submit', 'draft', 'import'])

/** How `save` ran, for the deprecated write operations' result shapes. @internal */
export interface SaveOutcome {
  result: WriteResult
  /** `commit` went live, `draft` saved a publisher's draft, `submit` asked for review. */
  door: 'commit' | 'draft' | 'submit'
  /** The change set the save opened or updated. */
  pending: Pending | null
  /** The document the save committed (a `submit` the strategy approved at once included). */
  committed: Doc | null
  /** `submit`: the prepared change and the strategy's outcome. */
  submitted?: StrategyOutcome & { change: IncomingChange }
}

/** Options the deprecated write operations pass to `runSave`. @internal */
export interface RunSaveOptions {
  /** Attribution for revisions, audit and the review queue (default: the context's actor). */
  by?: string
  /** `agent` stages the save as an agent proposal whoever the context's actor is (the agent tools). */
  door?: 'agent' | 'human'
  /** `empty`: build on the collection's empty document instead of the working copy (`create_document`). */
  base?: 'working' | 'empty'
}

/** How `act` ran, for the deprecated `actOnChange` operation. @internal */
export interface ActOutcome {
  result: ActResult
  outcome: StrategyOutcome
}

function assertCanWrite(ctx: AccessContext): void {
  if (ctx.scope)
    throw new CmsError(
      'Forbidden: a preview context cannot write.',
      'FORBIDDEN',
    )
  if (actorOf(ctx).type === 'public')
    throw new CmsError('Forbidden: sign in to write.', 'UNAUTHORIZED')
}

async function writeResult(
  ctx: AccessContext,
  collection: string,
  id: string,
  doc: Doc | null,
): Promise<ActResult> {
  const [state, actions] = await Promise.all([
    documentWriteState(collection, id),
    availableDocumentActions(ctx, collection, id),
  ])
  return {
    id,
    collection,
    doc: doc ? redactFor(ctx, collection, doc) : null,
    state,
    availableActions: actions.map((a) => ({ ...a })),
  }
}

/**
 * `saveAs` with how it ran. The door follows the writer: an agent's save is
 * the strategy's `submit` from an agent; a person who may publish the
 * collection saves with `edit` (live, or `draft` while a published document
 * keeps its live version unless `publish` is set); anyone else `submit`s
 * for review. A trusted context saves as a publisher.
 *
 * @internal
 */
export async function runSave(
  ctx: AccessContext,
  options: SaveOptions,
  run: RunSaveOptions = {},
): Promise<SaveOutcome> {
  const bag = await validateWithStandardSchema(saveInput, options)
  const { collection: name, id } = bag
  const collection = requireWritableCollection(name)
  assertCanWrite(ctx)
  const writer = withMode(ctx, 'edit')
  const actor = actorOf(ctx)
  const by = run.by ?? actor.id
  const session = bypassesRules(ctx) ? undefined : ctx.session
  const agent = run.door ? run.door === 'agent' : actor.type === 'agent'

  const live = await readDocumentAs(WRITE_VERB_READ, name, id)
  const open = await readDocumentWithPendingAs(WRITE_VERB_READ, name, id)
  if (bag.create && (live || open.doc))
    throw new CmsError(
      `Document "${id}" already exists in ${name}.`,
      'CONFLICT',
    )
  const patch = bag.doc as Doc
  if (session)
    assertCollectionAccess(
      session,
      name,
      live && !bag.create ? 'update' : 'create',
      live ?? patch,
    )
  const publisher = (doc: Doc) =>
    !agent &&
    (!session || canAccessCollection(session, collection, 'publish', doc))
  // A save merges onto the writer's own open change set; another door's is
  // refused by the strategy until it's resolved.
  const ownSource = agent
    ? 'agent'
    : publisher(live ?? patch)
      ? 'draft'
      : 'review'
  const working =
    run.base === 'empty'
      ? null
      : open.pendingSource === ownSource
        ? open.doc
        : live
  const merged: Doc = { ...working, ...patch }
  const safe = session
    ? protectWrite(name, merged, run.base === 'empty' ? null : live, session)
    : merged
  const expectedRevision =
    bag.expectedRevision ??
    (typeof live?._revision === 'number' ? live._revision : 0)

  if (agent || !publisher(live ?? safe)) {
    const submitted = await submitWrite({
      collection: name,
      docId: id,
      type: live ? 'update' : 'create',
      doc: safe,
      actor: by,
      source: agent ? 'agent' : 'review',
      ...(bag.instruction ? { instruction: bag.instruction } : {}),
      expectedRevision: agent ? bag.expectedRevision : expectedRevision,
      expectedPendingVersion: bag.expectedPendingVersion,
      // The agent tools stage as the named agent, as `stageWrite` does.
      ...(run.door === 'agent' && actor.type !== 'agent'
        ? {}
        : { ctx: writer }),
    })
    const doc =
      submitted.committed ?? submitted.pending?.after ?? submitted.change.doc
    return {
      result: (await writeResult(writer, name, id, doc)) as WriteResult,
      door: 'submit',
      pending: submitted.pending,
      committed: submitted.committed,
      submitted,
    }
  }

  const keepLive =
    live?.published === true && safe.published !== false && !bag.publish
  if (keepLive) {
    const pending = await saveDraft(name, id, safe, {
      actor: by,
      expectedRevision,
      expectedPendingVersion: bag.expectedPendingVersion,
      ...(bag.instruction ? { summary: bag.instruction } : {}),
      ctx: writer,
    })
    return {
      result: (await writeResult(
        writer,
        name,
        id,
        pending.after,
      )) as WriteResult,
      door: 'draft',
      pending,
      committed: null,
    }
  }
  const committed = await commitDocument(name, id, safe, {
    actor: by,
    expectedRevision,
    expectedPendingVersion: bag.expectedPendingVersion,
    ...(bag.instruction ? { summary: bag.instruction } : {}),
    ...(session ? { session } : {}),
    ctx: writer,
  })
  return {
    result: (await writeResult(writer, name, id, committed)) as WriteResult,
    door: 'commit',
    pending: null,
    committed,
  }
}

/**
 * Save `doc`, a patch of top-level fields, as `ctx`: merged onto the
 * writer's own open change set, else onto the live document; a missing
 * document is created (`create: true` refuses an existing one). The
 * strategy decides what the save does: an agent's is staged for review; a
 * publisher's goes live, or becomes a draft of a published document unless
 * `publish` is set; anyone else's is submitted for review. Returns the
 * working copy (the next baseline for an editor), the state, and the
 * actions `ctx` can take next.
 */
export async function saveAs(
  ctx: AccessContext,
  options: SaveOptions,
): Promise<WriteResult> {
  return (await runSave(ctx, options)).result
}

/**
 * `actAs` with the strategy's outcome.
 *
 * @internal
 */
export async function runAct(
  ctx: AccessContext,
  options: ActOptions,
): Promise<ActOutcome> {
  const bag = await validateWithStandardSchema(actInput, options)
  const { collection, id, action } = bag
  requireWritableCollection(collection)
  assertCanWrite(ctx)
  const access = withMode(ctx, 'edit')
  const open = await readDocumentWithPendingAs(WRITE_VERB_READ, collection, id)
  const live = await readDocumentAs(WRITE_VERB_READ, collection, id)
  assertReadable(access, collection, { id, doc: live ?? open.doc })
  if (
    bag.expectedVersion !== undefined &&
    (open.pendingVersion ?? 0) !== bag.expectedVersion
  )
    throw new CmsError(
      'This change set changed since you loaded it. Reload and try again.',
      'CONFLICT',
      open.pendingId ? { pendingId: open.pendingId } : undefined,
    )
  if (CHANGE_CARRYING_ACTIONS.has(action))
    throw new CmsError(
      `"${action}" carries a document: save it with save.`,
      'BAD_REQUEST',
    )
  const offered = await availableDocumentActions(access, collection, id)
  if (!offered.some((a) => a.type === action))
    throw new CmsError(
      `"${action}" is not available to you on this document.`,
      'FORBIDDEN',
    )
  if (
    typeof bag.publishAt === 'string' &&
    Number.isNaN(Date.parse(bag.publishAt))
  )
    throw new CmsError(
      `Invalid publishAt datetime: "${bag.publishAt}"`,
      'BAD_REQUEST',
    )
  const outcome = await actOnDocument(access, {
    collection,
    id,
    action: {
      type: action,
      input: {
        ...(bag.publishAt !== undefined ? { publishAt: bag.publishAt } : {}),
        ...(bag.reason ? { reason: bag.reason } : {}),
      },
    },
  })
  const after = await readDocumentWithPendingAs(WRITE_VERB_READ, collection, id)
  return {
    result: await writeResult(access, collection, id, after.doc),
    outcome,
  }
}

/**
 * Run `action`, one of the actions the document's strategy offers `ctx`
 * (`approve`, `reject`, `discard`, `schedule`, or a custom step), and
 * return where the document stands. Saving content is `saveAs`.
 */
export async function actAs(
  ctx: AccessContext,
  options: ActOptions,
): Promise<ActResult> {
  return (await runAct(ctx, options)).result
}
