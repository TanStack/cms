/**
 * Admin UI strings. Apps translate the admin with
 * `defineCms({ admin: { locale: 'de', messages: { 'nav.content': 'Inhalte', … } } })`;
 * missing ids fall back to English.
 */
import { Fragment, createElement } from 'react'
import type { ReactNode } from 'react'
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

  'theme.toggle': 'Theme',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'theme.system': 'System',
  'theme.switchTo': 'Switch theme (currently {mode})',

  'palette.open': 'Command palette',
  'palette.openShortcut': 'Open command palette (Ctrl/⌘+K)',
  'palette.title': 'Command palette',
  'palette.placeholder': 'Search commands and documents…',
  'palette.empty': 'No matching commands.',
  'palette.hint': '↑↓ to navigate · ↵ to run · esc to close',
  'palette.group.navigate': 'Go to',
  'palette.group.create': 'Create',
  'palette.group.documents': 'Documents',
  'palette.go.content': 'Go to Content',
  'palette.go.agent': 'Go to Content agent',
  'palette.go.review': 'Go to Review queue',
  'palette.go.settings': 'Go to Settings',
  'palette.go.collection': 'Go to {label}',
  'palette.create.new': 'New {label}',
  'palette.searching': 'Searching…',
  'palette.docIn': 'in {label}',

  'content.collections': 'Collections',
  'content.allCollections': 'All collections',
  'content.search': 'Search documents',
  'content.searchPlaceholder': 'Search documents by title or content…',
  'content.statusFilter': 'Status filter',
  'content.status.all': 'all',
  'content.status.published': 'published',
  'content.status.draft': 'draft',
  'content.status.scheduled': 'scheduled',
  'content.status.trash': 'trash',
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
  'content.bulk.restore': 'Restore',
  'content.bulk.purge': 'Delete permanently',
  'content.bulk.confirmDelete':
    'Move {count} document(s) to the trash? You can restore them later.',
  'content.bulk.confirmPurge':
    'Permanently delete {count} document(s)? This cannot be undone.',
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
  'editor.sharePreview': 'Share preview link',
  'editor.previewLinkCopied': 'Preview link copied ✓',
  'editor.previewLinkFailed': 'Could not create a preview link.',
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
  'content.create.titlePlaceholder': 'New {label} title…',
  'content.create.idPlaceholder': 'url-safe-id',
  'editor.unknownCollection': 'Unknown collection: {name}',
  'editor.saveFailed': 'Save failed.',
  'editor.discardFailed': 'Discard failed.',
  'editor.deleteFailed': 'Delete failed.',
  'editor.deleteUnavailable': 'Delete operation is not available.',
  'editor.restoreFailed': 'Restore failed.',
  'editor.fieldErrors': 'Fix the highlighted fields and save again.',
  'editor.conflict':
    'Someone else changed this document after you opened it. Reload to see their version, or overwrite it with yours.',
  'editor.reloadLatest': 'Reload latest',
  'editor.overwrite': 'Overwrite',
  'editor.dismiss': 'Dismiss',
  'editor.unsavedChanges': 'You have unsaved changes.',
  'editor.leaveWithoutSaving': 'Leave without saving',
  'editor.keepEditing': 'Keep editing',
  'editor.revisions': 'Revisions ({count})',
  'editor.restore': 'Restore',
  'editor.referencedBy': 'Referenced by ({count})',
  'editor.deleteConfirmReferenced':
    'Delete document? Referenced by {count} document(s).',

  'field.invalidJson': 'Invalid JSON: {error}',
  'field.localeTabs': '{label} language',
  'field.select': '— Select —',
  'field.none': '— None —',
  'field.tagsPlaceholder': 'Comma-separated tags…',
  'field.relationEmpty': 'No {label} documents available',
  'field.relationSearch': 'Search {label}…',
  'field.relationNoMatches': 'No matching {label} documents',
  'field.relationMore':
    'Showing the first {count} matches. Keep typing to narrow the list.',
  'field.relationRemove': 'Remove {title}',
  'field.colorPicker': '{label} picker',
  'field.slugPlaceholder': 'Generated from the title when empty',
  'field.urlPlaceholder': 'https://… or /path',
  'field.moveItemUp': 'Move item {n} up',
  'field.moveItemDown': 'Move item {n} down',
  'field.removeItem': 'Remove item {n}',
  'field.addItem': '+ Add {label}',
  'field.noBlocks': 'No blocks yet. Add one below.',
  'field.addBlock': '+ Add block',
  'field.moveBlockUp': 'Move {label} block up',
  'field.moveBlockDown': 'Move {label} block down',
  'field.removeBlock': 'Remove {label} block',

  'diff.title': 'Proposed changes',
  'diff.noChanges': 'The agent did not change anything.',
  'diff.updated': '(updated)',
  'diff.approve': 'Approve',
  'diff.reject': 'Reject',

  'media.noImage': 'no image',
  'media.upload': 'Upload',
  'media.uploading': 'Uploading…',
  'media.uploadFailed': 'Upload failed.',
  'media.library': 'Media library',
  'media.libraryCount': 'Media library ({count})',
  'media.hideLibrary': 'Hide library',
  'media.loading': 'Loading…',
  'media.empty': 'No uploaded media files yet.',
  'media.remove': 'Remove',
  'media.use': 'Use {name}',
  'media.delete': 'Delete {name}',
  'media.deleteFile': 'Delete file',
  'media.confirmForceDelete': '{message} Delete it anyway?',
  'media.aiEditPlaceholder': 'Edit with AI, e.g. "make it sunset, add fog"',
  'media.aiGeneratePlaceholder':
    'Generate with AI, e.g. "a cozy homelab server rack"',
  'media.aiFailed': 'Image AI failed.',
  'media.generate': 'Generate',
  'media.edit': 'Edit',
  'media.generating': 'Generating…',
  'media.proposed': 'Proposed image — approve to use it',
  'media.discard': 'Discard',
  'media.altText': 'Alt text',
  'media.altPlaceholder': 'Describe the image for screen readers',
  'media.altSaving': 'Saving…',
  'media.altSaved': 'Saved',
  'media.altFailed': 'Could not save the alt text.',
  'media.caption': 'Caption',
  'media.captionPlaceholder': 'Caption shown with the asset',
  'media.credit': 'Credit',
  'media.creditPlaceholder': 'Attribution or source',
  'media.description': 'Description',
  'media.descriptionPlaceholder': 'Longer description',
  'media.tags': 'Tags',
  'media.tagsPlaceholder': 'Comma-separated tags',
  'media.metaFailed': 'Could not save the metadata.',
  'media.search': 'Search media',
  'media.searchPlaceholder': 'Search by name, alt, or tag',
  'media.filterAll': 'All types',
  'media.filterImage': 'Images',
  'media.filterVideo': 'Video',
  'media.filterAudio': 'Audio',
  'media.filterDoc': 'Documents',
  'media.loadMore': 'Load more',
  'media.showingCount': 'Showing {shown} of {total}',

  'markdown.label': 'Markdown',
  'markdown.placeholder': 'Write Markdown here…',
  'markdown.h1': 'Heading 1',
  'markdown.h2': 'Heading 2',
  'markdown.h3': 'Heading 3',
  'markdown.bold': 'Bold (Cmd/Ctrl+B)',
  'markdown.italic': 'Italic (Cmd/Ctrl+I)',
  'markdown.strike': 'Strikethrough',
  'markdown.bulletList': 'Bullet list',
  'markdown.bulletListShort': '• List',
  'markdown.numberedList': 'Numbered list',
  'markdown.numberedListShort': '1. List',
  'markdown.taskList': 'Task list',
  'markdown.taskListShort': '☑ Task',
  'markdown.quote': 'Blockquote',
  'markdown.quoteShort': '❝ Quote',
  'markdown.inlineCode': 'Inline code',
  'markdown.codeBlock': 'Code block',
  'markdown.codeBlockShort': 'Code block',
  'markdown.link': 'Link (Cmd/Ctrl+K)',
  'markdown.linkShort': 'Link',
  'markdown.table': 'Insert table',
  'markdown.tableShort': 'Table',
  'markdown.rule': 'Horizontal rule',
  'markdown.aiAssist': 'AI Assist',
  'markdown.mode.write': 'Write',
  'markdown.mode.split': 'Split',
  'markdown.mode.preview': 'Preview',
  'markdown.previewingAi':
    'Previewing AI-proposed Markdown changes — review below and approve or discard.',
  'markdown.approveAi': 'Approve AI edit',
  'markdown.aiPlaceholder':
    'Ask AI to edit this {label} — e.g. "add an intro paragraph and bullet points"',
  'markdown.aiFailed': 'Markdown AI edit failed.',
  'markdown.writing': 'Writing…',
  'markdown.rewrite': '✨ Rewrite with AI',
  'markdown.quickActions': 'Quick actions:',
  'markdown.prompt.clarity': 'Improve clarity and flow',
  'markdown.prompt.concise': 'Make it more concise',
  'markdown.prompt.examples': 'Expand with concrete examples',
  'markdown.prompt.bullets': 'Format key points as a bullet list',
  'markdown.prompt.table': 'Add a comparison table',
  'markdown.livePreview': 'Live Preview',
  'markdown.nothingToPreview': 'Nothing to preview yet…',
  'markdown.words': '{count} words',
  'markdown.lines': '{count} lines',
  'markdown.chars': '{count} chars',
  'markdown.gfmHint': 'Markdown & GFM tables supported',
  'markdown.save': 'Save Markdown',
  'markdown.saving': 'Saving…',

  'review.intro':
    'Every change proposed by an agent — in-app, MCP, or WebMCP — waits here for human approval. Nothing is published until you approve it.',
  'review.empty':
    'Nothing waiting for review. Changes proposed by external agents or MCP will appear here.',
  'review.emptyWithAgent':
    'Nothing waiting for review. Ask the content agent to create something.',
  'review.actor.contentAgent': 'Content agent',
  'review.actor.mcp': 'MCP (external agent)',
  'review.actor.webmcp': 'WebMCP (browser agent)',
  'review.type.create': 'create',
  'review.type.update': 'update',
  'review.type.delete': 'delete',
  'review.deleteWarning':
    'Approving this change will permanently delete {target}. The fields below will be removed:',
  'review.conflict': 'The live document changed after this was proposed.',
  'review.conflictHelp':
    'Approving now would overwrite those newer changes. Reject the proposal, or approve it anyway.',
  'review.approveAnyway': 'Approve anyway',
  'review.approvePublish': 'Approve & publish',
  'review.approveDelete': 'Approve & delete',
  'review.approveDraft': 'Approve as draft',
  'review.reject': 'Reject',
  'review.audit': 'Audit trail',
  'review.decision.approved': 'approved',
  'review.decision.rejected': 'rejected',
  'review.blockCount': '{count} block(s)',
  'review.imageRemoved': '(image removed)',
  'review.imageUpdated': '(image updated)',

  // Editorial collaboration: comments + assignment
  'comments.title': 'Comments',
  'comments.titleCount': 'Comments ({count})',
  'comments.empty': 'No comments yet.',
  'comments.placeholder': 'Leave a comment…',
  'comments.add': 'Comment',
  'comments.reply': 'Reply',
  'comments.replyPlaceholder': 'Reply…',
  'comments.resolve': 'Resolve',
  'comments.reopen': 'Reopen',
  'comments.resolved': 'Resolved',
  'comments.delete': 'Delete',
  'comments.onField': 'on {field}',
  'assignee.label': 'Assigned to',
  'assignee.unassigned': 'Unassigned',
  'assignee.assign': 'Assign',
  'assignee.placeholder': 'User id',
  'assignee.save': 'Save',
  'assignee.clear': 'Unassign',
  'content.assignedToMe': 'Assigned to me',

  'agent.intro':
    'Ask it to create or edit content. Every write is staged to the {reviewQueue} for your approval — nothing publishes on its own.',
  'agent.reviewQueue': 'review queue',
  'agent.reviewChanges': 'Review changes →',
  'agent.notConfigured': 'AI Content Agent Not Configured',
  'agent.notConfiguredHelp':
    'To use the conversational content agent, pass a {package} text adapter as {option} in your CMS config.',
  'agent.goToContent': 'Go to Content Manager',
  'agent.tryThese': 'Try one of these:',
  'agent.suggestion1':
    'Write a blog post announcing our new SQLite-backed self-hosting mode.',
  'agent.suggestion2':
    'Create an FAQ page covering install, backups, and Tailscale remote access.',
  'agent.suggestion3':
    'Draft a short "pricing" page: metered AI credits, no per-seat fees.',
  'agent.working': 'Working…',
  'agent.failed': 'The agent failed.',
  'agent.placeholder': 'Ask the content agent to create or edit something…',
  'agent.send': 'Send',

  'settings.adminOnly': 'Settings are limited to administrators.',
  'settings.apiKeys': 'API keys',
  'settings.intro':
    'Give each agent, MCP client, or integration its own key. A key acts with its role’s permissions, optionally limited to some collections. Send it as {header}.',
  'settings.copyNow': 'Copy this key now. It won’t be shown again.',
  'settings.done': 'Done',
  'settings.createForm': 'Create API key',
  'settings.createFailed': 'Could not create key.',
  'settings.name': 'Name',
  'settings.namePlaceholder': 'e.g. Claude Desktop',
  'settings.role': 'Role',
  'settings.collections': 'Collections',
  'settings.collectionsHint': '(none selected = all)',
  'settings.create': 'Create key',
  'settings.activeKeys': 'Active keys',
  'settings.noKeys': 'No keys yet.',
  'settings.lastUsed': 'last used {date}',
  'settings.neverUsed': 'never used',
  'settings.revoke': 'Revoke',
  'settings.revokeKey': 'Revoke {name}',
  'settings.revokedCount': '{count} revoked key(s).',

  'settings.access': 'Who has access',
  'settings.accessIntro':
    'Map a user to a CMS role. Identity comes from your auth provider; the CMS assigns the role. Enable auth.roleMapping for it to take effect.',
  'settings.userIdentifier': 'User id or email',
  'settings.userIdentifierHint': '(the provider id, or an email)',
  'settings.userIdentifierPlaceholder': 'user-123 or jane@example.com',
  'settings.grantAccess': 'Grant access',
  'settings.noMappings': 'No user role mappings yet.',
  'settings.removeMapping': 'Remove access for {name}',
  'settings.remove': 'Remove',
  'settings.mappingScope': 'all collections',
  'settings.mappingId': 'id: {id}',

  'settings.users': 'Users',
  'settings.usersIntro':
    'Users owned by the built-in DB auth provider. Only shown when createDbAuth is configured.',
  'settings.noUsers': 'No users yet.',
  'settings.email': 'Email',
  'settings.emailPlaceholder': 'jane@example.com',
  'settings.password': 'Password (optional)',
  'settings.passwordHint': '(leave blank to send an invite)',
  'settings.createUser': 'Create user',
  'settings.inviteToken': 'Invite token (copy now, shown once):',
  'settings.pending': 'pending invite',
  'settings.disabled': 'disabled',
  'settings.disable': 'Disable',
  'settings.enable': 'Enable',
  'settings.activityLog': 'Activity log',
  'settings.activityIntro':
    'A read-only record of security-relevant actions: review decisions and admin changes such as API-key management. Secrets are never recorded.',
  'settings.activityEmpty': 'No activity recorded yet.',
  'settings.activityLoadFailed': 'Could not load the activity log.',
  'settings.activityActor': 'by {actor}',
  'settings.activityReview': '{decision} {type} in {collection}',
  'settings.activityApiKeyCreate': 'Created API key {target}',
  'settings.activityApiKeyRevoke': 'Revoked API key {target}',
  'settings.activitySettingsUpdate': 'Updated settings {target}',
  'settings.activityGeneric': '{action} {target}',
} as const

export type AdminMessageId = keyof typeof defaultAdminMessages

function template(id: AdminMessageId): string {
  let overrides: Record<string, string> | undefined
  try {
    overrides = getCmsConfig().admin?.messages
  } catch {
    overrides = undefined
  }
  return overrides?.[id] ?? defaultAdminMessages[id]
}

function interpolate(
  text: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (m, key: string) =>
    key in vars ? String(vars[key]) : m,
  )
}

/** Translate an admin message id, interpolating `{name}` placeholders. */
export function adminT(
  id: AdminMessageId,
  vars?: Record<string, string | number>,
): string {
  return interpolate(template(id), vars)
}

/**
 * Translate a message whose `{name}` placeholders are React nodes (links,
 * `<code>`), so translators can reorder them within the sentence.
 */
export function adminRich(
  id: AdminMessageId,
  nodes: Record<string, ReactNode>,
): ReactNode {
  return template(id)
    .split(/(\{\w+\})/)
    .map((part, i) => {
      const key = /^\{(\w+)\}$/.exec(part)?.[1]
      return createElement(
        Fragment,
        { key: i },
        key !== undefined && key in nodes ? nodes[key] : part,
      )
    })
}

/** The admin UI locale (`defineCms({ admin: { locale } })`), default `en`. */
export function adminLocale(): string {
  try {
    return getCmsConfig().admin?.locale ?? 'en'
  } catch {
    return 'en'
  }
}
