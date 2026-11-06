/**
 * The short event names removed in favour of `document.*`:
 *
 * - `publish` → `document.published`, `unpublish` → `document.unpublished`,
 *   `delete` → `document.deleted`, `change` → `document.created` and
 *   `document.updated`, `update` → `document.updated`;
 * - in a webhook's `events` (an object literal with `url` and `events`) and
 *   the names passed to `onCmsEvent(names, listener)`, a single name becoming
 *   an array where it expands to two, duplicates dropped;
 * - the `CmsEventAlias` type → `CmsContentEvent`.
 *
 * `update` meant a `document.updated` of a document that stayed live, so each
 * rewrite of it is reported: check `event.doc?.published` where that matters
 * (a webhook without `events` still gets only those updates).
 */
import { Node, SyntaxKind } from 'ts-morph'
import type { Node as TsNode, SourceFile } from 'ts-morph'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

const RENAMES: Record<string, ReadonlyArray<string>> = {
  publish: ['document.published'],
  unpublish: ['document.unpublished'],
  delete: ['document.deleted'],
  change: ['document.created', 'document.updated'],
  update: ['document.updated'],
}
const renamed = (name: string) =>
  Object.hasOwn(RENAMES, name) ? RENAMES[name] : undefined
const UPDATE_WARNING =
  "'update' → 'document.updated', which also fires for documents that aren't live; check event.doc?.published if only live updates matter"

function literalValue(node: TsNode): string | undefined {
  return Node.isStringLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node)
    ? node.getLiteralText()
    : undefined
}

/** Where event names are listed: a webhook's `events`, or `onCmsEvent`'s first argument. */
function eventLists(file: SourceFile): Array<TsNode> {
  const out: Array<TsNode> = []
  for (const prop of file.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
    if (prop.getName() !== 'events') continue
    const obj = prop.getParent()
    if (!Node.isObjectLiteralExpression(obj) || !obj.getProperty('url'))
      continue
    const init = prop.getInitializer()
    if (init) out.push(init)
  }
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression()
    const name = Node.isPropertyAccessExpression(callee)
      ? callee.getName()
      : callee.getText()
    if (name !== 'onCmsEvent' || call.getArguments().length < 2) continue
    out.push(call.getArguments()[0]!)
  }
  return out
}

function rewriteList(node: TsNode, ctx: CodemodContext): TextEdit | undefined {
  const quote = (text: string) => text[0] ?? "'"
  const one = literalValue(node)
  if (one !== undefined) {
    const to = renamed(one)
    if (!to) return undefined
    if (one === 'update') ctx.warn(UPDATE_WARNING, node)
    const q = quote(node.getText())
    const names = to.map((n) => `${q}${n}${q}`)
    return {
      start: node.getStart(),
      end: node.getEnd(),
      text: names.length === 1 ? names[0]! : `[${names.join(', ')}]`,
    }
  }
  if (!Node.isArrayLiteralExpression(node)) return undefined
  const elements = node.getElements()
  if (!elements.some((el) => renamed(literalValue(el) ?? ''))) return undefined
  const seen = new Set<string>()
  const out: Array<string> = []
  for (const el of elements) {
    const value = literalValue(el)
    if (value === undefined) {
      out.push(el.getText())
      continue
    }
    if (value === 'update') ctx.warn(UPDATE_WARNING, el)
    const q = quote(el.getText())
    for (const name of renamed(value) ?? [value]) {
      if (seen.has(name)) continue
      seen.add(name)
      out.push(`${q}${name}${q}`)
    }
  }
  return {
    start: node.getStart(),
    end: node.getEnd(),
    text: `[${out.join(', ')}]`,
  }
}

function transform(file: SourceFile, ctx: CodemodContext): void {
  const edits: Array<TextEdit> = []
  for (const list of eventLists(file)) {
    const edit = rewriteList(list, ctx)
    if (edit) edits.push(edit)
  }

  for (const decl of file.getImportDeclarations()) {
    if (!decl.getModuleSpecifierValue().startsWith('@tanstack/cms-core'))
      continue
    const named = decl.getNamedImports()
    const alias = named.find((n) => n.getName() === 'CmsEventAlias')
    if (!alias) continue
    const local = alias.getAliasNode()?.getText()
    const has = named.some((n) => n.getName() === 'CmsContentEvent')
    const names = named.flatMap((n) => {
      if (n !== alias) return [n.getText()]
      if (has) return []
      return [local ? `CmsContentEvent as ${local}` : 'CmsContentEvent']
    })
    const list = named[0]!.getParentOrThrow()
    edits.push({
      start: list.getStart(),
      end: list.getEnd(),
      text: `{ ${names.join(', ')} }`,
    })
    if (local) continue
    for (const ref of file.getDescendantsOfKind(SyntaxKind.TypeReference)) {
      const name = ref.getTypeName()
      if (!Node.isIdentifier(name) || name.getText() !== 'CmsEventAlias')
        continue
      edits.push({
        start: name.getStart(),
        end: name.getEnd(),
        text: 'CmsContentEvent',
      })
      const declaration = ref.getFirstAncestorByKind(
        SyntaxKind.VariableDeclaration,
      )
      const init = declaration?.getInitializer()
      if (
        init &&
        declaration!.getTypeNode()?.containsRange(ref.getPos(), ref.getEnd())
      ) {
        const edit = rewriteList(init, ctx)
        if (edit) edits.push(edit)
      }
    }
  }
  applyEdits(file, edits)
}

export const eventNamesCodemod: Codemod = {
  name: 'event-names',
  description:
    'Short event names (`publish`, `unpublish`, `delete`, `change`, `update`) in webhook `events` and `onCmsEvent` filters → `document.*`; `CmsEventAlias` → `CmsContentEvent`.',
  mightApply: (text) =>
    text.includes('events') ||
    text.includes('onCmsEvent') ||
    text.includes('CmsEventAlias'),
  transform,
}
