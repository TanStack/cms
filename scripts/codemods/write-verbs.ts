/**
 * The removed write and listing operations → `save` / `list`:
 *
 * - the `@tanstack/cms-api/start` server functions: `saveDoc` → `save`,
 *   `createDoc` → `save` with `create: true` (and `doc: {}` when it had
 *   none), `listPublishedDocuments` → `list` with `populate: false`;
 * - the same operation names passed as a string (`call('createDoc', bag)`,
 *   `client.op('saveDoc', bag)`) or in an `/ops/<name>` URL, with the bag
 *   (the next object argument, a `JSON.stringify({ … })` request body, or a
 *   Playwright `data`) completed the same way;
 * - the agent tools `create_document` / `update_document` → `save_document`
 *   (`create: true` for a create), names in arrays deduplicated;
 * - the client's `client.collection(c).published(opts)` → `client.list({
 *   collection: c, …opts, populate: false })`, `.save(id, doc, opts)` →
 *   `client.save({ collection: c, id, doc, …opts })` and `.create(id, doc)`
 *   → `client.save({ collection: c, id, doc, create: true })`.
 *
 * A write whose result is used gets a `// TODO(write-verbs): …` marker (and
 * a warning): `save` returns `{ id, collection, doc, state,
 * availableActions }`, not `{ staged, draft, pendingId, resultingDocument }`.
 * So does a listing with a `locale`, which `list` reads as the document
 * locale rather than resolving localized fields.
 *
 * Left alone, with a warning: `actOnChange` (`act` takes the change set's
 * document, `{ collection, id }`, not the change set id; step 31 of
 * `docs/deployment/upgrading.md` has the recipe), bags it can't read, and
 * aliased or namespace imports of the server functions.
 */
import { Node, SyntaxKind } from 'ts-morph'
import type {
  ArrayLiteralExpression,
  CallExpression,
  Expression,
  ObjectLiteralExpression,
  PropertyAccessExpression,
  SourceFile,
} from 'ts-morph'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

type Fill = 'create' | 'populate'

interface Target {
  to: string
  fill?: Fill
  write: boolean
}

/** Operation (and Start server function) names. */
const OPS: Record<string, Target> = {
  saveDoc: { to: 'save', write: true },
  createDoc: { to: 'save', fill: 'create', write: true },
  listPublishedDocuments: { to: 'list', fill: 'populate', write: false },
}
const TOOLS: Record<string, Target> = {
  create_document: { to: 'save_document', fill: 'create', write: true },
  update_document: { to: 'save_document', write: true },
}
const NAMES: Record<string, Target> = { ...OPS, ...TOOLS }
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined
const ACT_ON_CHANGE = 'actOnChange'
const START_SPECIFIER = '@tanstack/cms-api/start'
const URL_NAME = new RegExp(
  `/ops/(${[...Object.keys(NAMES), ACT_ON_CHANGE].join('|')})(?![\\w-])`,
)

export const TODO = {
  result:
    'save returns { id, collection, doc, state, availableActions }: `staged` is state.changeSet?.source === "review", `draft` is source === "draft", `pendingId` is state.changeSet?.id, `resultingDocument` is doc',
  locale:
    'list reads `locale` as the document locale; the old listing resolved localized fields for it (use localizeDoc on each item)',
} as const
type Todo = keyof typeof TODO

const ACT_WARNING =
  'actOnChange: removed; call act with the change set’s document ({ collection, id: <document id>, action, … }), not the change set id; see step 31 of docs/deployment/upgrading.md'

function unwrap(node: Node): Node {
  let e = node
  while (
    Node.isParenthesizedExpression(e) ||
    Node.isAsExpression(e) ||
    Node.isSatisfiesExpression(e) ||
    Node.isNonNullExpression(e)
  )
    e = e.getExpression()
  return e
}

function objectArg(node: Node | undefined): ObjectLiteralExpression | null {
  if (!node) return null
  const e = unwrap(node)
  return Node.isObjectLiteralExpression(e) ? e : null
}

function property(obj: ObjectLiteralExpression, key: string): Node | undefined {
  const prop = obj.getProperty(key)
  if (prop && Node.isPropertyAssignment(prop)) return prop.getInitializer()
  if (prop && Node.isShorthandPropertyAssignment(prop)) return prop
  return undefined
}

function hasSpread(obj: ObjectLiteralExpression): boolean {
  return obj.getProperties().some((p) => Node.isSpreadAssignment(p))
}

function indentAt(file: SourceFile, pos: number): string {
  const text = file.getFullText()
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart))![0]
}

/** An edit appending `entries` (`key: value`) to an object literal. */
function appendTo(
  obj: ObjectLiteralExpression,
  entries: ReadonlyArray<string>,
): TextEdit | null {
  if (!entries.length) return null
  const props = obj.getProperties()
  const last = props.at(-1)
  if (!last) {
    const pos = obj.getStart() + 1
    return {
      start: pos,
      end: obj.getEnd() - 1,
      text: ` ${entries.join(', ')} `,
    }
  }
  const file = obj.getSourceFile()
  const multiline =
    file.getLineAndColumnAtPos(obj.getStart()).line !==
    file.getLineAndColumnAtPos(obj.getEnd()).line
  const comma = last.getNextSiblingIfKind(SyntaxKind.CommaToken)
  if (!multiline)
    return {
      start: last.getEnd(),
      end: last.getEnd(),
      text: `, ${entries.join(', ')}`,
    }
  const indent = indentAt(file, last.getStart())
  const lines = entries.map((e) => `\n${indent}${e},`).join('')
  return comma
    ? { start: comma.getEnd(), end: comma.getEnd(), text: lines }
    : {
        start: last.getEnd(),
        end: last.getEnd(),
        text: `,${lines.slice(0, -1)}`,
      }
}

/** Complete a bag for its new verb; reports what it can't read. */
function fill(
  obj: ObjectLiteralExpression | null,
  how: Fill | undefined,
  where: Node,
  ctx: CodemodContext,
  todos: Set<Todo>,
): TextEdit | null {
  if (!how) return null
  const need =
    how === 'create'
      ? 'add `create: true` to its input'
      : 'add `populate: false` to its input'
  if (!obj) {
    ctx.warn(
      Node.isCallExpression(where) || how === 'create'
        ? `input not an object literal: ${need} by hand`
        : 'list populates relations by default: send `populate: false` (in `?input=<json>` for a GET) to keep ids',
      where,
    )
    return null
  }
  if (how === 'populate' && property(obj, 'locale')) todos.add('locale')
  if (hasSpread(obj) && !property(obj, how)) {
    ctx.warn(`input has a spread: check it doesn't set ${how}`, obj)
  }
  const entries: Array<string> = []
  if (how === 'create') {
    if (!property(obj, 'create')) entries.push('create: true')
    if (!property(obj, 'doc') && !hasSpread(obj)) entries.push('doc: {}')
  } else if (!property(obj, 'populate')) {
    entries.push('populate: false')
  }
  return appendTo(obj, entries)
}

function isUsed(call: Node): boolean {
  let node = call
  let parent = node.getParent()
  while (
    parent &&
    (Node.isAwaitExpression(parent) || Node.isParenthesizedExpression(parent))
  ) {
    node = parent
    parent = node.getParent()
  }
  return !Node.isExpressionStatement(parent) && !Node.isVoidExpression(parent)
}

function statementOf(node: Node): Node {
  return (
    node.getFirstAncestor(
      (a) =>
        Node.isStatement(a) &&
        (Node.isBlock(a.getParent()) ||
          Node.isSourceFile(a.getParent()) ||
          Node.isCaseClause(a.getParent()) ||
          Node.isModuleBlock(a.getParent())),
    ) ?? node
  )
}

/** The request bag an `/ops/<name>` URL argument is sent with, if readable. */
function requestBag(literal: Node): ObjectLiteralExpression | null {
  const call = literal.getParent()
  if (!Node.isCallExpression(call) && !Node.isNewExpression(call)) return null
  const args = call.getArguments()
  if (args[0] !== literal) return null
  const init = objectArg(args[1])
  if (!init) return null
  const data = objectArg(property(init, 'data'))
  if (data) return data
  const body = property(init, 'body')
  if (body && Node.isCallExpression(unwrap(body))) {
    const stringify = unwrap(body) as CallExpression
    if (stringify.getExpression().getText() === 'JSON.stringify')
      return objectArg(stringify.getArguments()[0])
  }
  return null
}

function literalText(node: Node): string | undefined {
  return Node.isStringLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node)
    ? node.getLiteralText()
    : undefined
}

/** `client.collection(c)` as written, or the `const` it was assigned to. */
function collectionCall(receiver: Expression): CallExpression | undefined {
  const isCollection = (n: Node | undefined): n is CallExpression => {
    if (!n || !Node.isCallExpression(n)) return false
    const callee = n.getExpression()
    return (
      Node.isPropertyAccessExpression(callee) &&
      callee.getName() === 'collection' &&
      n.getArguments().length === 1 &&
      !Node.isSpreadElement(n.getArguments()[0]!)
    )
  }
  const e = unwrap(receiver)
  if (isCollection(e)) return e
  if (!Node.isIdentifier(e)) return undefined
  const decl = e
    .getSourceFile()
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .find((d) => d.getName() === e.getText())
  const init = decl?.getInitializer()
  return init && isCollection(unwrap(init))
    ? (unwrap(init) as CallExpression)
    : undefined
}

const CLIENT_METHODS = new Set(['published', 'save', 'create'])

function clientRewrite(
  call: CallExpression,
  ctx: CodemodContext,
  todos: Set<Todo>,
): TextEdit | null {
  const callee = call.getExpression()
  if (!Node.isPropertyAccessExpression(callee)) return null
  const method = callee.getName()
  if (!CLIENT_METHODS.has(method)) return null
  const scoped = collectionCall(callee.getExpression())
  if (!scoped) return null
  const client = (
    scoped.getExpression() as PropertyAccessExpression
  ).getExpression()
  const collection = scoped.getArguments()[0]!.getText()
  const args = call.getArguments()
  if (args.some((a) => Node.isSpreadElement(a))) {
    ctx.warn(
      `collection().${method} with spread arguments: rewrite by hand`,
      call,
    )
    return null
  }
  const entry = (key: string, node: Node | undefined, fallback = '{}') => {
    const text = node?.getText() ?? fallback
    return text === key ? key : `${key}: ${text}`
  }
  const spread = (node: Node | undefined): Array<string> => {
    if (!node) return []
    const obj = objectArg(node)
    if (!obj) return [`...${node.getText()}`]
    return obj.getProperties().map((p) => p.getText())
  }
  let verb: string
  let entries: Array<string>
  if (method === 'published') {
    const opts = objectArg(args[0])
    if (opts && property(opts, 'locale')) todos.add('locale')
    verb = 'list'
    entries = [
      `collection: ${collection}`,
      ...spread(args[0]),
      'populate: false',
    ]
  } else if (method === 'save') {
    if (args.length < 2) return null
    verb = 'save'
    entries = [
      `collection: ${collection}`,
      entry('id', args[0]),
      entry('doc', args[1]),
      ...spread(args[2]),
    ]
  } else {
    if (args.length < 1) return null
    verb = 'save'
    entries = [
      `collection: ${collection}`,
      entry('id', args[0]),
      entry('doc', args[1]),
      'create: true',
    ]
  }
  if (verb === 'save' && isUsed(call)) todos.add('result')
  return {
    start: call.getStart(),
    end: call.getEnd(),
    text: `${client.getText()}.${verb}({ ${entries.join(', ')} })`,
  }
}

function transform(file: SourceFile, ctx: CodemodContext): void {
  const edits: Array<TextEdit> = []
  const todosAt = new Map<Node, Set<Todo>>()
  const handled = new Set<Node>()
  let renamedWrites = false

  const mark = (node: Node, todos: Set<Todo>) => {
    if (!todos.size) return
    const stmt = statementOf(node)
    const set = todosAt.get(stmt) ?? new Set<Todo>()
    for (const t of todos) {
      if (!set.has(t)) ctx.warn(`TODO: ${TODO[t]}`, node)
      set.add(t)
    }
    todosAt.set(stmt, set)
  }

  // The Start server functions.
  const startNames = new Map<string, Target>()
  for (const decl of file.getImportDeclarations()) {
    if (decl.getModuleSpecifierValue() !== START_SPECIFIER) continue
    if (decl.getNamespaceImport())
      ctx.warn(
        `namespace import of ${START_SPECIFIER}: rewrite removed server functions by hand`,
        decl,
      )
    const named = decl.getNamedImports()
    const keep: Array<string> = []
    const add = new Set<string>()
    let changed = false
    for (const spec of named) {
      const name = spec.getName()
      const target = own(OPS, name)
      if (name === ACT_ON_CHANGE) ctx.warn(ACT_WARNING, spec)
      if (!target) {
        keep.push(spec.getText())
        continue
      }
      if (spec.getAliasNode()) {
        ctx.warn(`aliased import of ${name}: rewrite by hand`, spec)
        keep.push(spec.getText())
        continue
      }
      startNames.set(name, target)
      add.add(target.to)
      changed = true
    }
    if (!changed) continue
    const present = new Set(named.map((n) => n.getName()))
    for (const name of add) if (!present.has(name)) keep.push(name)
    const list = named[0]!.getParentOrThrow()
    edits.push({
      start: list.getStart(),
      end: list.getEnd(),
      text: `{ ${keep.join(', ')} }`,
    })
  }

  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression()
    if (Node.isIdentifier(callee)) {
      const target = startNames.get(callee.getText())
      if (target) {
        const todos = new Set<Todo>()
        edits.push({
          start: callee.getStart(),
          end: callee.getEnd(),
          text: target.to,
        })
        const arg = objectArg(call.getArguments()[0])
        const data = arg ? objectArg(property(arg, 'data')) : null
        const edit = fill(data, target.fill, call, ctx, todos)
        if (edit) edits.push(edit)
        if (target.write && isUsed(call)) todos.add('result')
        mark(call, todos)
        continue
      }
      if (callee.getText() === ACT_ON_CHANGE) continue
    }
    const todos = new Set<Todo>()
    const edit = clientRewrite(call, ctx, todos)
    if (edit) {
      edits.push(edit)
      handled.add(call)
      mark(call, todos)
    }
  }

  const insideHandled = (node: Node) =>
    [...handled].some(
      (h) => h.getPos() <= node.getPos() && node.getEnd() <= h.getEnd(),
    )

  // Operation and tool names as strings, and `/ops/<name>` URLs.
  const arrays = new Map<ArrayLiteralExpression, Array<Node>>()
  const literals = [
    ...file.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...file.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
  ]
  for (const literal of literals) {
    if (insideHandled(literal)) continue
    if (literal.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)) continue
    const value = literalText(literal)!
    const target = own(NAMES, value)
    if (value === ACT_ON_CHANGE) {
      ctx.warn(ACT_WARNING, literal)
      continue
    }
    if (target) {
      const parent = literal.getParent()
      if (Node.isArrayLiteralExpression(parent)) {
        const list = arrays.get(parent) ?? []
        list.push(literal)
        arrays.set(parent, list)
        continue
      }
      const quote = literal.getText()[0]
      edits.push({
        start: literal.getStart(),
        end: literal.getEnd(),
        text: `${quote}${target.to}${quote}`,
      })
      if (target.write) renamedWrites = true
      if (Node.isCallExpression(parent) && target.fill) {
        const args = parent.getArguments()
        const bag = args[args.indexOf(literal as Expression) + 1]
        if (bag) {
          const todos = new Set<Todo>()
          const edit = fill(objectArg(bag), target.fill, parent, ctx, todos)
          if (edit) edits.push(edit)
          mark(parent, todos)
        }
      }
      continue
    }
    const match = URL_NAME.exec(value)
    if (!match) continue
    const name = match[1]!
    if (name === ACT_ON_CHANGE) {
      ctx.warn(ACT_WARNING, literal)
      continue
    }
    const to = NAMES[name]!
    const text = literal.getText()
    const index = text.indexOf(`/ops/${name}`)
    edits.push({
      start: literal.getStart() + index + '/ops/'.length,
      end: literal.getStart() + index + '/ops/'.length + name.length,
      text: to.to,
    })
    if (to.write) renamedWrites = true
    if (to.fill) {
      const todos = new Set<Todo>()
      const edit = fill(requestBag(literal), to.fill, literal, ctx, todos)
      if (edit) edits.push(edit)
      mark(literal, todos)
    }
  }
  for (const kind of [
    SyntaxKind.TemplateHead,
    SyntaxKind.TemplateMiddle,
    SyntaxKind.TemplateTail,
  ]) {
    for (const part of file.getDescendantsOfKind(kind)) {
      const match = URL_NAME.exec(part.getText())
      if (!match) continue
      const name = match[1]!
      if (name === ACT_ON_CHANGE) {
        ctx.warn(ACT_WARNING, part)
        continue
      }
      const to = NAMES[name]!
      const start = part.getStart() + match.index + '/ops/'.length
      edits.push({ start, end: start + name.length, text: to.to })
      if (to.write) renamedWrites = true
      if (to.fill) {
        const template = part.getFirstAncestorByKind(
          SyntaxKind.TemplateExpression,
        )
        const todos = new Set<Todo>()
        const edit = template
          ? fill(requestBag(template), to.fill, part, ctx, todos)
          : null
        if (edit) edits.push(edit)
        mark(part, todos)
      }
    }
  }
  for (const [array, renamed] of arrays) {
    const seen = new Set<string>()
    const elements = array.getElements().flatMap((el) => {
      const value = literalText(el)
      const name =
        value !== undefined && renamed.includes(el) ? NAMES[value]!.to : value
      if (name !== undefined) {
        if (seen.has(name)) return []
        seen.add(name)
      }
      if (!renamed.includes(el)) return [el.getText()]
      const quote = el.getText()[0]
      return [`${quote}${name}${quote}`]
    })
    if (renamed.some((el) => NAMES[literalText(el)!]!.write))
      renamedWrites = true
    edits.push({
      start: array.getStart(),
      end: array.getEnd(),
      text: `[${elements.join(', ')}]`,
    })
  }
  if (!edits.length) return
  if (renamedWrites)
    ctx.warn(
      'save and save_document return { id, collection, doc, state, availableActions }; check code that reads the old result ({ staged, pendingId, resultingDocument, … })',
    )

  for (const [stmt, todos] of todosAt) {
    const pos = stmt.getStart()
    const indent = indentAt(file, pos)
    const text = [...todos]
      .map((t) => `// TODO(write-verbs): ${TODO[t]}\n${indent}`)
      .join('')
    const same = edits.find((e) => e.start === pos && e.end > pos)
    if (same) same.text = text + same.text
    else edits.push({ start: pos, end: pos, text })
  }
  applyEdits(file, edits)
}

export const writeVerbsCodemod: Codemod = {
  name: 'write-verbs',
  description:
    'Removed operations (`saveDoc`, `createDoc`, `listPublishedDocuments`), agent tools (`create_document`, `update_document`) and client `collection()` helpers → `save` / `list` / `save_document`, with TODO markers where the result differs; reports `actOnChange`.',
  mightApply: (text) =>
    [...Object.keys(NAMES), ACT_ON_CHANGE, '.published(', '.create('].some(
      (n) => text.includes(n),
    ) || /\.collection\([^)]*\)/.test(text),
  transform,
}
