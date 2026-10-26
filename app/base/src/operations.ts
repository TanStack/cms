import { createServerOnlyFn } from '@tanstack/react-start'
import { defineOp } from '@tanstack/cms-core'
import { z } from 'zod'
import type { CmsOpContext } from '@tanstack/cms-core'
import { trendsInput } from './trends'
import { draftInput, draftRef } from './schema-registry'

export const onboardingInput = z.object({
  step: z.enum(['intro', 'template', 'pairings', 'preview']),
  message: z.string().trim().max(500).default(''),
})
export const preferencesInput = z.object({
  name: z.string().trim().min(1).max(100),
  pairingsEnabled: z.boolean(),
})
export const wpEvacuateInput = z
  .object({
    url: z.string().trim().optional(),
    wxr: z.string().optional(),
  })
  .refine((v) => Boolean(v.url || v.wxr), {
    message: 'Provide either a WordPress URL or a WXR XML export.',
  })
export const baseOps = [
  defineOp({
    name: 'baseListSchemas',
    agent: { kind: 'read' },
    method: 'GET',
    access: 'settings.manage',
    description: 'Admin schema registry, drafts, and published history.',
    input: z.object({}),
    run: createServerOnlyFn(
      async (_: Record<string, never>, ctx: CmsOpContext) =>
        (await import('./schema-registry.server')).listSchemas(ctx),
    ),
  }),
  defineOp({
    name: 'baseProposeCollection',
    access: 'settings.manage',
    agent: { kind: 'write' },
    description:
      'Propose and validate a new collection or additive schema changes. Inspect baseListSchemas first for exact version/draftVersion. Returns a schemaDraft and preview for human approval; NEVER publishes. Wait for a person to approve before adding records.',
    input: draftInput,
    run: createServerOnlyFn(
      async (input: z.infer<typeof draftInput>, ctx: CmsOpContext) =>
        (await import('./chat.server')).proposeCollection(input, ctx),
    ),
  }),
  defineOp({
    name: 'baseSaveSchemaDraft',
    method: 'POST',
    access: 'settings.manage',
    description:
      'Save a schema draft with optimistic version checks. Does not change published collections.',
    input: draftInput,
    run: createServerOnlyFn(
      async (data: z.infer<typeof draftInput>, ctx: CmsOpContext) =>
        (await import('./schema-registry.server')).saveSchemaDraft(data, ctx),
    ),
  }),
  defineOp({
    name: 'baseValidateSchemaDraft',
    method: 'POST',
    access: 'settings.manage',
    description:
      'Preview schema changes, affected records, and validation errors without changing data.',
    input: draftRef,
    run: createServerOnlyFn(
      async (data: z.infer<typeof draftRef>, ctx: CmsOpContext) =>
        (await import('./schema-registry.server')).validateSchemaDraft(
          data,
          ctx,
        ),
    ),
  }),
  defineOp({
    name: 'basePublishSchemaDraft',
    method: 'POST',
    access: 'settings.manage',
    description:
      'Validate, migrate, and publish an additive schema draft atomically. Explicit human approval required; not an agent tool.',
    input: draftRef,
    run: createServerOnlyFn(
      async (data: z.infer<typeof draftRef>, ctx: CmsOpContext) =>
        (await import('./schema-registry.server')).publishSchemaDraft(
          data,
          ctx,
        ),
    ),
  }),
  defineOp({
    name: 'baseDiscardSchemaDraft',
    method: 'POST',
    access: 'settings.manage',
    description:
      'Discard a schema draft without changing its published collection.',
    input: draftRef,
    run: createServerOnlyFn(
      async (data: z.infer<typeof draftRef>, ctx: CmsOpContext) =>
        (await import('./schema-registry.server')).discardSchemaDraft(
          data,
          ctx,
        ),
    ),
  }),
  defineOp({
    name: 'baseDashboard',
    method: 'GET',
    access: 'content.read',
    description: 'Shop settings and navigation.',
    input: z.object({}),
    run: createServerOnlyFn(
      async (_: Record<string, never>, ctx: CmsOpContext) =>
        (await import('./operations.server')).dashboard(ctx),
    ),
  }),
  defineOp({
    name: 'baseOnboardingTurn',
    access: 'content.read',
    description: 'Inspect the scripted coffee-shop setup.',
    input: onboardingInput,
    run: createServerOnlyFn(
      async (data: z.infer<typeof onboardingInput>, ctx: CmsOpContext) =>
        (await import('./operations.server')).onboardingTurn(data, ctx),
    ),
  }),
  defineOp({
    name: 'baseCompleteOnboarding',
    access: 'settings.manage',
    description: 'Accept the coffee-shop setup.',
    input: preferencesInput,
    run: createServerOnlyFn(
      async (data: z.infer<typeof preferencesInput>, ctx: CmsOpContext) =>
        (await import('./operations.server')).completeOnboarding(data, ctx),
    ),
  }),
  defineOp({
    name: 'baseEvacuateWp',
    method: 'POST',
    access: 'settings.manage',
    description:
      'Evacuate a WordPress site from a live URL or WXR XML archive into Base dynamic collections, re-hosting media, installing Integration Skills, and staging SEO audits in the review queue.',
    input: wpEvacuateInput,
    run: createServerOnlyFn(
      async (data: z.infer<typeof wpEvacuateInput>, ctx: CmsOpContext) =>
        (await import('./operations.server')).evacuateWordPressToBase(
          data,
          ctx,
        ),
    ),
  }),
  defineOp({
    name: 'baseTrends',
    access: 'content.read',
    description:
      'Preview deterministic seven-day coffee-shop trends against a 28-day baseline. Does not save.',
    input: trendsInput,
    agent: { kind: 'read' },
    run: createServerOnlyFn(
      async (data: z.infer<typeof trendsInput>, ctx: CmsOpContext) =>
        (await import('./operations.server')).previewTrends(data, ctx),
    ),
  }),
  defineOp({
    name: 'baseSubmitReport',
    access: 'content.write',
    description:
      'Recompute and stage a trends report for human approval. Never publishes directly.',
    input: trendsInput,
    agent: { kind: 'write' },
    run: createServerOnlyFn(
      async (data: z.infer<typeof trendsInput>, ctx: CmsOpContext) =>
        (await import('./operations.server')).submitReport(data, ctx),
    ),
  }),
  defineOp({
    name: 'baseReadReport',
    method: 'GET',
    access: 'content.read',
    description: 'Read an approved report snapshot.',
    input: z.object({ id: z.string().min(1).max(150) }),
    run: createServerOnlyFn(async (data: { id: string }, ctx: CmsOpContext) =>
      (await import('./operations.server')).readReport(data.id, ctx),
    ),
  }),
  defineOp({
    name: 'baseReadPage',
    method: 'GET',
    access: 'content.read',
    description: 'Read a committed shop page.',
    input: z.object({ id: z.string().min(1).max(150) }),
    run: createServerOnlyFn(async (data: { id: string }, ctx: CmsOpContext) =>
      (await import('./operations.server')).readPage(data.id, ctx),
    ),
  }),
]
