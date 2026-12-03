import { z } from 'zod'
import { CmsError, defineCms, defineOp } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  commitDocument,
  getAs,
  listAs,
  publicContext,
  systemContext,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export interface SentEmailIssue {
  issueId: string
  subject: string
  recipients: Array<string>
}

export const sentIssuesOutbox: Array<SentEmailIssue> = []

export function registerEditorialPublicationCms(
  options: { dataDir?: string } = {},
) {
  sentIssuesOutbox.length = 0

  /**
   * Seam S4: Staff actors (`staff:author`, `staff:editor`) authenticate into the
   * CMS. Site members (`member:free`, `member:paid`) are NOT CMS staff and
   * resolve to `null` for CMS staff auth so the canned admin fails closed.
   */
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const actor = request.headers.get('x-actor')
      if (actor === 'staff:editor') {
        return { id: 'ed-1', name: 'Managing Editor', role: 'editor' }
      }
      if (actor === 'staff:author') {
        return { id: 'au-1', name: 'Contributing Writer', role: 'author' }
      }
      if (actor === 'staff:admin') {
        return { id: 'ad-1', name: 'Publisher', role: 'admin' }
      }
      return null
    },
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ops: [
      defineOp({
        name: 'readPublicationIssue',
        method: 'GET',
        access: 'public',
        description:
          'Read a published issue, enforcing paywall gating for paid-tier issues (Seam S4).',
        input: z.object({
          issueId: z.string(),
          memberEmail: z.string().email().optional(),
        }),
        run: async (input) => {
          const doc = (
            await getAs(publicContext(), {
              collection: 'issue',
              id: input.issueId,
            })
          )?.doc
          if (!doc || !doc.published) {
            throw new CmsError('Issue not found.', 'NOT_FOUND')
          }
          if (doc.accessTier === 'paid') {
            if (!input.memberEmail) {
              return {
                id: input.issueId,
                title: doc.title,
                paywalled: true,
                body: null,
              }
            }
            const subs = await listAs(
              systemContext('paywall: subscriptions are server-owned records'),
              {
                collection: 'memberSubscription',
                where: { email: input.memberEmail },
                limit: 1,
              },
            )
            const memberTier = subs.items[0]?.doc.tier
            if (memberTier !== 'paid') {
              return {
                id: input.issueId,
                title: doc.title,
                paywalled: true,
                body: null,
              }
            }
          }
          return {
            id: input.issueId,
            title: doc.title,
            paywalled: false,
            body: doc.body,
          }
        },
      }),
      defineOp({
        name: 'sendNewsletterIssue',
        method: 'POST',
        access: 'content.publish',
        description:
          'Send a published editorial issue by email to all active paid/free subscribers.',
        input: z.object({ issueId: z.string() }),
        run: async (input, ctx) => {
          const doc =
            (
              await getAs(ctx.access, {
                collection: 'issue',
                id: input.issueId,
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          if (!doc || !doc.published) {
            throw new CmsError(
              'Only published issues can be sent as newsletters.',
              'BAD_REQUEST',
            )
          }
          const subs = await listAs(
            systemContext('newsletter: active subscriptions', { mode: 'live' }),
            {
              collection: 'memberSubscription',
              limit: 200,
            },
          )
          const recipients = subs.items
            .filter((s) => doc.accessTier === 'free' || s.doc.tier === 'paid')
            .map((s) => String(s.doc.email))
          sentIssuesOutbox.push({
            issueId: input.issueId,
            subject: String(doc.title),
            recipients,
          })
          await commitDocument('issue', input.issueId, {
            ...doc,
            emailSent: true,
            published: true,
          })
          return { sent: true, recipientCount: recipients.length, recipients }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
