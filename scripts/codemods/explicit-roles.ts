/**
 * Declare a collection's content roles (`imageField`, `summaryField`,
 * `bylineField`, `bodyField`, `dateField`) explicitly, set to the field the
 * name-based fallbacks removed from `@tanstack/cms-core` used to pick:
 *
 * - image: the first `image` field, else the first of `hero`, `image`,
 *   `coverImage`, `featuredImage`, `cover` (a `url` or `text` field);
 * - summary: the first of `excerpt`, `description`, `summary`, `subheading`
 *   (a `text`, `textarea`, or `markdown` field);
 * - byline: a `text` field named `author`;
 * - body: the first `markdown`, else `richtext`, field that isn't the summary;
 * - date: `publishedDate`, else `date`.
 *
 * A collection is an object literal with both `titleField` and `fields`.
 * Roles already declared are kept. Fields it can't read statically (spreads,
 * helper calls other than `seoField()`) are reported, since a role could hide
 * there.
 */
import { Node } from 'ts-morph'
import type {
  ArrayLiteralExpression,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

const ROLES = [
  'imageField',
  'summaryField',
  'bylineField',
  'bodyField',
  'dateField',
] as const
type Role = (typeof ROLES)[number]

const IMAGE_NAMES = ['hero', 'image', 'coverImage', 'featuredImage', 'cover']
const SUMMARY_NAMES = ['excerpt', 'description', 'summary', 'subheading']
const SUMMARY_TYPES = new Set(['text', 'textarea', 'markdown'])
const DATE_NAMES = ['publishedDate', 'date']

interface FieldInfo {
  name: string
  type: string
}

function stringProp(obj: ObjectLiteralExpression, key: string) {
  const prop = obj.getProperty(key)
  if (!prop || !Node.isPropertyAssignment(prop)) return undefined
  let init = prop.getInitializer()
  while (init && Node.isAsExpression(init)) init = init.getExpression()
  if (
    init &&
    (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init))
  ) {
    return init.getLiteralValue()
  }
  return undefined
}

/** The `fields` array literal, following a same-file `const` if needed. */
function fieldsArray(
  obj: ObjectLiteralExpression,
): ArrayLiteralExpression | undefined {
  const prop = obj.getProperty('fields')
  let init: Node | undefined
  let symbol
  if (prop && Node.isPropertyAssignment(prop)) {
    init = prop.getInitializer()
    if (init && Node.isIdentifier(init)) symbol = init.getSymbol()
  } else if (prop && Node.isShorthandPropertyAssignment(prop)) {
    symbol = prop.getValueSymbol()
  }
  if (symbol) {
    const decl = symbol
      .getDeclarations()
      .find((d) => Node.isVariableDeclaration(d))
    init =
      decl && Node.isVariableDeclaration(decl)
        ? decl.getInitializer()
        : undefined
  }
  while (
    init &&
    (Node.isAsExpression(init) || Node.isSatisfiesExpression(init))
  ) {
    init = init.getExpression()
  }
  return init && Node.isArrayLiteralExpression(init) ? init : undefined
}

function readFields(array: ArrayLiteralExpression): {
  fields: Array<FieldInfo>
  unreadable: number
} {
  const fields: Array<FieldInfo> = []
  let unreadable = 0
  for (const el of array.getElements()) {
    if (Node.isObjectLiteralExpression(el)) {
      const name = stringProp(el, 'name')
      const type = stringProp(el, 'type')
      if (name && type) fields.push({ name, type })
      else unreadable++
      continue
    }
    if (
      Node.isCallExpression(el) &&
      el.getExpression().getText() === 'seoField'
    ) {
      fields.push({ name: 'seo', type: 'group' })
      continue
    }
    unreadable++
  }
  return { fields, unreadable }
}

/** The field each undeclared role resolved to under the removed fallbacks. */
function inferRoles(
  fields: ReadonlyArray<FieldInfo>,
  declared: Partial<Record<Role, string>>,
): Partial<Record<Role, string>> {
  const named = (names: ReadonlyArray<string>, ok: (t: string) => boolean) =>
    names
      .map((n) => fields.find((f) => f.name === n))
      .find((f) => f && ok(f.type))?.name
  const out: Partial<Record<Role, string>> = {}
  out.imageField =
    fields.find((f) => f.type === 'image')?.name ??
    named(IMAGE_NAMES, (t) => t === 'url' || t === 'text')
  out.summaryField = named(SUMMARY_NAMES, (t) => SUMMARY_TYPES.has(t))
  out.bylineField = fields.find(
    (f) => f.name === 'author' && f.type === 'text',
  )?.name
  const summary = declared.summaryField ?? out.summaryField
  const bodyCandidates = fields.filter((f) => f.name !== summary)
  out.bodyField =
    bodyCandidates.find((f) => f.type === 'markdown')?.name ??
    bodyCandidates.find((f) => f.type === 'richtext')?.name
  out.dateField = named(DATE_NAMES, () => true)
  for (const role of ROLES) {
    if (declared[role] !== undefined || out[role] === undefined) {
      delete out[role]
    }
  }
  return out
}

function rewrite(
  obj: ObjectLiteralExpression,
  ctx: CodemodContext,
): TextEdit | undefined {
  const titleProp = obj.getProperty('titleField')
  if (!titleProp || !Node.isPropertyAssignment(titleProp)) return undefined
  const array = fieldsArray(obj)
  if (!array) {
    if (obj.getProperty('fields')) {
      ctx.warn(
        "collection fields aren't an array literal; declare its roles by hand",
        obj,
      )
    }
    return undefined
  }
  const declared: Partial<Record<Role, string>> = {}
  for (const role of ROLES) {
    if (obj.getProperty(role)) declared[role] = stringProp(obj, role) ?? ''
  }
  const { fields, unreadable } = readFields(array)
  const roles = inferRoles(fields, declared)
  const missing = ROLES.filter((r) => declared[r] === undefined && !roles[r])
  if (unreadable && missing.length) {
    ctx.warn(
      `collection has fields the codemod can't read; check ${missing.join(', ')} by hand`,
      obj,
    )
  }
  const entries = ROLES.filter((r) => roles[r])
  if (!entries.length) return undefined

  const quote = titleProp.getInitializer()?.getText().startsWith('"')
    ? '"'
    : "'"
  const multiline = obj.getText().includes('\n')
  const file = obj.getSourceFile().getFullText()
  const indent = file.slice(titleProp.getStartLinePos(), titleProp.getStart())
  const sep = multiline ? `\n${indent}` : ' '
  const text = entries
    .map((r) => `,${sep}${r}: ${quote}${roles[r]}${quote}`)
    .join('')
  return { start: titleProp.getEnd(), end: titleProp.getEnd(), text }
}

export const explicitRoles: Codemod = {
  name: 'explicit-roles',
  description:
    'Declare collection roles (imageField, summaryField, bylineField, bodyField, dateField) that the removed name-based fallbacks used to pick',
  mightApply: (text) => text.includes('titleField'),
  transform(file: SourceFile, ctx: CodemodContext) {
    const edits: Array<TextEdit> = []
    file.forEachDescendant((node) => {
      if (!Node.isObjectLiteralExpression(node)) return
      if (!node.getProperty('titleField') || !node.getProperty('fields')) return
      const e = rewrite(node, ctx)
      if (e) edits.push(e)
    })
    applyEdits(file, edits)
  },
}
