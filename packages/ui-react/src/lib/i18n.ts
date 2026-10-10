/**
 * Admin UI strings. Apps translate the admin with
 * `defineCms({ admin: { locale: 'de', messages: { 'nav.content': 'Inhalte', … } } })`;
 * missing ids fall back to English.
 */
import { getCmsConfig } from '@tanstack/cms-core'

export const defaultAdminMessages = {
  'shell.admin': 'admin',
  'shell.skipToContent': 'Skip to content',
  'shell.mainNav': 'Admin',
  'shell.viewSite': 'View site ↗',
  'shell.accessRequired': 'CMS access required',
  'shell.signedInNoRole':
    'You are currently signed in as {name} ({role}), which has no CMS role.',
  'shell.unauthenticated':
    'You are currently unauthenticated. Please sign in with a CMS account to access the admin.',
  'shell.backToSite': '← Back to public site',
  'nav.content': 'Content',
  'nav.agent': 'Content agent',
  'nav.review': 'Review queue',
  'nav.settings': 'Settings',

  'content.collections': 'Collections',
  'content.allCollections': 'All collections',
  'content.search': 'Search documents',
  'content.searchPlaceholder': 'Search documents by title or content…',
  'content.statusFilter': 'Status filter',
  'content.status.all': 'all',
  'content.status.published': 'published',
  'content.status.draft': 'draft',
  'content.status.scheduled': 'scheduled',
  'content.scheduledOn': 'scheduled ({date})',
  'content.awaitingReview': 'awaiting review',
  'content.singleton': 'singleton',
  'content.readOnly': 'read-only',
  'content.editSingleton': 'Edit {label} →',
  'content.new': '+ New {label}',
  'content.cancel': 'Cancel',
  'content.empty': 'No matching documents.',
  'content.viewAll': 'View all {total} {label} →',
  'content.pagination': 'Pagination',
  'content.previous': '← Previous',
  'content.next': 'Next →',
  'content.pageOf': 'Page {page} of {count}',
  'content.columns': 'Columns',
  'content.column.title': 'Title',
  'content.column.status': 'Status',
  'content.column.updated': 'Updated',
  'content.sortBy': 'Sort by {column}',
  'content.selectAll': 'Select all on this page',
  'content.selectRow': 'Select {title}',
  'content.selected': '{count} selected',
  'content.bulk.publish': 'Publish',
  'content.bulk.unpublish': 'Unpublish',
  'content.bulk.delete': 'Delete',
  'content.bulk.confirmDelete':
    'Delete {count} document(s)? This cannot be undone.',
  'content.bulk.done': '{action}: {ok} succeeded, {failed} failed.',
  'content.bulk.clear': 'Clear selection',
  'content.create.title': 'Title',
  'content.create.id': 'Document ID / Slug',
  'content.create.invalidId':
    'Please enter a valid URL-safe document ID or title.',
  'content.create.failed': 'Failed to create document.',
  'content.create.submit': 'Create & Edit →',
  'content.create.busy': 'Creating…',

  'editor.draftBadge': 'Draft · live unchanged',
  'editor.viewOnSite': 'View on site ↗',
  'editor.deleteConfirm': 'Delete document?',
  'editor.confirm': 'Confirm',
  'editor.cancel': 'Cancel',
  'editor.delete': 'Delete',
  'editor.discardDraft': 'Discard draft',
  'editor.saveDraft': 'Save draft',
  'editor.draftSaved': 'Draft saved ✓',
  'editor.submitted': 'Submitted for review ✓',
  'editor.published': 'Published ✓',
  'editor.saved': 'Saved ✓',
  'editor.publishChanges': 'Publish changes',
  'editor.save': 'Save',
  'editor.submitForReview': 'Submit for review',
  'editor.saveShortcut': 'Save (Ctrl/⌘+S)',
  'editor.agent': 'Editing agent',
  'editor.agentPlaceholder':
    'e.g. Rewrite the body to be warmer and add a call to action.',
  'editor.propose': 'Propose changes',
  'editor.thinking': 'Thinking…',
  'editor.publishing': 'Publishing & schedule',
  'editor.published.label': 'Published',
  'editor.published.on': 'Visible as published content',
  'editor.published.off': 'Saved as draft',
  'editor.fieldReadOnly': 'You can’t change this field.',
  'editor.scheduledPublish': 'Scheduled publish',
  'editor.scheduledUnpublish': 'Scheduled unpublish',
  'editor.clear': 'Clear',
  'editor.locale': 'Locale',
  'editor.translationOf': 'Translation of',
  'editor.localeVariants': 'Locale variants',
  'editor.canonical': 'canonical',
  'editor.addTranslation': 'Add translation',
  'editor.addTranslationIn': 'Translate into {locale}',
  'content.localeFilter': 'Locale',
  'content.allLocales': 'All locales',
} as const

export type AdminMessageId = keyof typeof defaultAdminMessages

function interpolate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (m, key: string) =>
    key in vars ? String(vars[key]) : m,
  )
}

/** Translate an admin message id, interpolating `{name}` placeholders. */
export function adminT(
  id: AdminMessageId,
  vars?: Record<string, string | number>,
): string {
  let overrides: Record<string, string> | undefined
  try {
    overrides = getCmsConfig().admin?.messages
  } catch {
    overrides = undefined
  }
  return interpolate(overrides?.[id] ?? defaultAdminMessages[id], vars)
}

/** The admin UI locale (`defineCms({ admin: { locale } })`), default `en`. */
export function adminLocale(): string {
  try {
    return getCmsConfig().admin?.locale ?? 'en'
  } catch {
    return 'en'
  }
}
