import { describe, expect, it } from 'vitest'
import { createCompatWpDefinition } from '../src/definition'
import { createCompatWpPlugin } from '../src/connector'
import {
  DEFAULT_COMMENTS_COLLECTION,
  moderatedStatus,
} from '../src/features/comments'
import {
  MODERATE_COMMENT_OP,
  SUBMIT_COMMENT_OP,
} from '../src/features/comment-ops'
import { DEFAULT_FORMS_COLLECTION } from '../src/features/forms'
import { SUBMIT_FORM_OP, submissionTitle } from '../src/features/form-ops'
import { DEFAULT_TAXONOMY_COLLECTION } from '../src/features/taxonomy'
import { APPLY_REDIRECTS_OP } from '../src/features/redirect-ops'

describe('comment moderation transitions', () => {
  it('maps actions to statuses and rejects unknown ones', () => {
    expect(moderatedStatus('approve')).toBe('approved')
    expect(moderatedStatus('unapprove')).toBe('pending')
    expect(moderatedStatus('spam')).toBe('spam')
    expect(moderatedStatus('trash')).toBe('trash')
    expect(moderatedStatus('nope')).toBeNull()
  })
})

describe('submissionTitle', () => {
  it('combines name and email', () => {
    expect(submissionTitle('Ada', 'ada@x.com')).toBe('Ada <ada@x.com>')
    expect(submissionTitle('Ada')).toBe('Ada')
    expect(submissionTitle(undefined, 'ada@x.com')).toBe('ada@x.com')
    expect(submissionTitle()).toBe('Form submission')
  })
})

describe('createCompatWpDefinition feature collections', () => {
  it('adds none by default', () => {
    expect(createCompatWpDefinition().collections ?? []).toHaveLength(0)
  })

  it('adds exactly the enabled collections', () => {
    const def = createCompatWpDefinition({
      comments: true,
      forms: true,
      taxonomy: true,
    })
    expect((def.collections ?? []).map((c) => c.name)).toEqual([
      DEFAULT_COMMENTS_COLLECTION,
      DEFAULT_FORMS_COLLECTION,
      DEFAULT_TAXONOMY_COLLECTION,
    ])
    // Each carries a moderation/inbox `status` field.
    for (const c of def.collections ?? []) {
      if (c.name === DEFAULT_TAXONOMY_COLLECTION) continue
      expect(c.fields.some((f) => f.name === 'status')).toBe(true)
    }
  })
})

describe('createCompatWpPlugin op attachment', () => {
  it('always attaches import-preview and apply-redirects, not submit ops', () => {
    const names =
      createCompatWpPlugin(createCompatWpDefinition()).ops?.map(
        (o) => o.name,
      ) ?? []
    expect(names).toContain(APPLY_REDIRECTS_OP)
    expect(names).not.toContain(SUBMIT_COMMENT_OP)
    expect(names).not.toContain(SUBMIT_FORM_OP)
  })

  it('attaches comment + form ops only when those collections are enabled', () => {
    const names =
      createCompatWpPlugin(
        createCompatWpDefinition({ comments: true, forms: true }),
      ).ops?.map((o) => o.name) ?? []
    expect(names).toContain(SUBMIT_COMMENT_OP)
    expect(names).toContain(MODERATE_COMMENT_OP)
    expect(names).toContain(SUBMIT_FORM_OP)
  })
})
