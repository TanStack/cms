/**
 * The older read verbs → the canonical `get` / `list` / `search`:
 *
 * - `queryDocumentsAs(ctx, bag)` → `listAs(ctx, bag)`, or `searchAs(ctx, bag)`
 *   with the bag unchanged when it uses what `list` doesn't have (`query`,
 *   `textQuery`, `relevance`, `collections` with more than one name, the
 *   array form of `where`, a `limit` literal above 500) or is passed by
 *   reference;
 * - `await readDocumentAs(ctx, c, id)` →
 *   `(await getAs(ctx, { collection: c, id, populate: false }))?.doc ?? null`;
 * - `await readDocumentBySlugAs(ctx, c, slug, { populate })` →
 *   `(await getAs(ctx, { collection: c, id: slug, populate })) ??
 *   (await getAs(ctx, { collection: c, locator: slug, populate }))`, the old
 *   slug-or-id lookup with the id match first. A locator is the slug, and the
 *   id only of a document without one;
 * - the deprecated forms without a context (`queryDocuments`, …) the same,
 *   as `publicContext()`;
 * - the same three methods on a `cmsAs(cms, ctx)` handle → `.list` / `.search`
 *   / `.get`.
 *
 * The rewrite keeps each read's result: `populate: false` is written out
 * wherever the old call didn't populate, because the new verbs populate by
 * default, and a `get` in a context that isn't provably `live`
 * (`publicContext()`, `{ mode: 'live' }`, `accessContext` without a mode)
 * gets `staged: false`, because the old verbs read the stored row and `get`
 * otherwise overlays staged changes. Where the result or a default still
 * differs, the statement gets a `// TODO(read-verbs): …` marker (and a
 * warning):
 *
 * - a list without `limit` now stops at 100 items, and a non-literal
 *   `limit` must stay at or under 500;
 * - list items are `{ id, collection, doc, relations? }`, without `title` and
 *   `published`, flagged where the items are used other than through those
 *   keys;
 * - a slug read whose key, context or handle can't be evaluated twice (or
 *   that isn't awaited) becomes a single `locator` read, which no longer
 *   finds a slugged document by its id.
 *
 * Left alone, with a warning: `includeDeleted`, reads that aren't awaited,
 * aliased and namespace imports, and `findDocumentBySlug(As)` (its
 * cross-collection `preferred` lookup has no `get` equivalent; step 31 of
 * `docs/deployment/upgrading.md` has the recipe).
 */
import { Node, SyntaxKind } from 'ts-morph'
import type {
  CallExpression,
  Expression,
  Identifier,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

type Kind = 'list' | 'read' | 'slug'

interface Verb {
  kind: Kind
  /** Takes the access context as its first argument. */
  ctx: boolean
}

const VERBS: Record<string, Verb> = {
  queryDocumentsAs: { kind: 'list', ctx: true },
  queryDocuments: { kind: 'list', ctx: false },
  readDocumentAs: { kind: 'read', ctx: true },
  readDocument: { kind: 'read', ctx: false },
  readDocumentBySlugAs: { kind: 'slug', ctx: true },
  readDocumentBySlug: { kind: 'slug', ctx: false },
}
const METHODS: Record<string, Kind> = {
  queryDocuments: 'list',
  readDocument: 'read',
  readDocumentBySlug: 'slug',
}
const NO_EQUIVALENT = new Set(['findDocumentBySlug', 'findDocumentBySlugAs'])
const LIST_KEYS = new Set([
  'collection',
  'locale',
  'where',
  'sort',
  'limit',
  'offset',
  'cursor',
  'populate',
])
const RESULT_KEYS = new Set(['id', 'doc', 'collection', 'relations'])
const ITERATORS = new Set(['map', 'forEach', 'some', 'every', 'flatMap'])
const MAX_LIMIT = 500

export const TODO = {
  limit:
    'list returns at most 100 items unless `limit` is set (the old verb returned every match); page with nextCursor',
  dynamicLimit: 'list rejects a `limit` above 500; page with nextCursor',
  shape:
    'list items are { id, collection, doc, relations? }, without title or published',
  locator:
    'a locator is the slug (the id only of a document without one); if this can be the id of a slugged document, try get({ id }) first',
} as const
type Todo = keyof typeof TODO

const SERVER_SPECIFIER =
  /^(@tanstack\/cms-core\/server|\.{1,2}(\/[\w.-]+)*\/server(\/store(\/(read|query|verbs))?)?)$/

interface Binding {
  /** The import's `{ … }` (or the destructuring pattern) to rewrite. */
  list: Node
  names: Array<string>
  /** Where the names are in scope: the file, or the destructuring's block. */
  scope: Node
}

function isServerImportCall(node: Node | undefined): boolean {
  if (!node) return false
  const call = Node.isAwaitExpression(node) ? node.getExpression() : node
  if (!Node.isCallExpression(call)) return false
  if (call.getExpression().getKind() !== SyntaxKind.ImportKeyword) return false
  const [spec] = call.getArguments()
  return (
    spec !== undefined &&
    Node.isStringLiteral(spec) &&
    SERVER_SPECIFIER.test(spec.getLiteralValue())
  )
}

function findBindings(file: SourceFile, ctx: CodemodContext): Array<Binding> {
  const out: Array<Binding> = []
  for (const decl of file.getImportDeclarations()) {
    if (!SERVER_SPECIFIER.test(decl.getModuleSpecifierValue())) continue
    if (decl.isTypeOnly()) continue
    const ns = decl.getNamespaceImport()
    if (ns) {
      ctx.warn(
        `namespace import: rewrite \`${ns.getText()}.<verb>(…)\` reads by hand`,
        ns,
      )
    }
    const named = decl.getNamedImports()
    if (!named.length) continue
    for (const spec of named) {
      if (VERBS[spec.getName()] && spec.getAliasNode()) {
        ctx.warn(`aliased import of ${spec.getName()}: rewrite by hand`, spec)
      }
    }
    out.push({
      list: named[0]!.getParentOrThrow(),
      names: named.map((n) => n.getText()),
      scope: file,
    })
  }
  for (const v of file.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const pattern = v.getNameNode()
    if (!Node.isObjectBindingPattern(pattern)) continue
    if (!isServerImportCall(v.getInitializer())) continue
    out.push({
      list: pattern,
      names: pattern.getElements().map((e) => e.getText()),
      scope:
        v.getFirstAncestor((a) => Node.isBlock(a) || Node.isSourceFile(a)) ??
        file,
    })
  }
  return out
}

function contains(outer: Node, inner: Node): boolean {
  return outer.getPos() <= inner.getPos() && inner.getEnd() <= outer.getEnd()
}

function bindingAt(
  bindings: ReadonlyArray<Binding>,
  name: string,
  node: Node,
): Binding | undefined {
  return bindings
    .filter((b) => b.names.includes(name) && contains(b.scope, node))
    .sort(
      (a, b) =>
        a.scope.getEnd() -
        a.scope.getPos() -
        (b.scope.getEnd() - b.scope.getPos()),
    )[0]
}

/** `x.name`, `{ name: … }`, a method or member named `name`. */
function isPropertyName(id: Identifier): boolean {
  const parent = id.getParent()
  if (Node.isPropertyAccessExpression(parent))
    return parent.getNameNode() === id
  return (
    (Node.isPropertyAssignment(parent) ||
      Node.isMethodDeclaration(parent) ||
      Node.isPropertySignature(parent) ||
      Node.isMethodSignature(parent) ||
      Node.isPropertyDeclaration(parent)) &&
    parent.getNameNode() === id
  )
}

function propertyName(prop: Node): string | undefined {
  if (
    Node.isPropertyAssignment(prop) ||
    Node.isShorthandPropertyAssignment(prop)
  )
    return prop.getName()
  return undefined
}

function propertyValue(prop: Node): Expression | undefined {
  if (Node.isPropertyAssignment(prop)) return prop.getInitializer()
  if (Node.isShorthandPropertyAssignment(prop)) return prop.getNameNode()
  return undefined
}

function unwrap(node: Expression): Expression {
  let n: Node = node
  while (Node.isParenthesizedExpression(n) || Node.isAsExpression(n))
    n = n.getExpression()
  return n as Expression
}

/** Whether `expr` is a context that reads published documents only. */
function isLiveContext(expr: Expression, file: SourceFile, depth = 0): boolean {
  const e = unwrap(expr)
  if (Node.isIdentifier(e)) {
    if (depth > 3) return false
    const decl = file
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((d) => d.getName() === e.getText())
    const init = decl?.getInitializer()
    return init ? isLiveContext(init, file, depth + 1) : false
  }
  if (!Node.isCallExpression(e)) return false
  const callee = e.getExpression().getText()
  const args = e.getArguments()
  const modeOf = (arg: Node | undefined): string | undefined => {
    if (!arg || !Node.isObjectLiteralExpression(arg)) return undefined
    const mode = arg.getProperty('mode')
    if (!mode) return undefined
    return Node.isPropertyAssignment(mode)
      ? mode.getInitializer()?.getText()
      : 'unknown'
  }
  const isLive = (text: string | undefined) =>
    text === `'live'` || text === `"live"`
  switch (callee) {
    case 'publicContext':
      return true
    case 'accessContext': {
      const arg = args[0]
      if (!arg || !Node.isObjectLiteralExpression(arg)) return false
      const mode = modeOf(arg)
      return mode === undefined || isLive(mode)
    }
    case 'systemContext':
      return isLive(modeOf(args[1]))
    case 'withMode':
      return isLive(args[1]?.getText())
    default:
      return false
  }
}

/** The statement `node` belongs to, directly inside a block or the file. */
function statementOf(node: Node): Node {
  let n = node
  for (;;) {
    const parent = n.getParent()
    if (
      !parent ||
      Node.isBlock(parent) ||
      Node.isSourceFile(parent) ||
      Node.isCaseClause(parent) ||
      Node.isDefaultClause(parent) ||
      Node.isModuleBlock(parent)
    )
      return n
    n = parent
  }
}

function indentAt(file: SourceFile, pos: number): string {
  const text = file.getFullText()
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart, pos))![0]
}

/** Rewrite `node`'s text with edits given as absolute file positions. */
function rewrite(node: Node, edits: ReadonlyArray<TextEdit>): string {
  const base = node.getStart()
  let text = node.getText()
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    text =
      text.slice(0, edit.start - base) + edit.text + text.slice(edit.end - base)
  }
  return text
}

/** References to `name` inside `scope`, other than its declaration `decl`. */
function referencesOf(
  scope: Node,
  name: string,
  decl: Node,
): Array<Identifier> {
  return scope
    .getDescendantsOfKind(SyntaxKind.Identifier)
    .filter(
      (i) =>
        i.getText() === name &&
        i !== decl &&
        i.getStart() > decl.getStart() &&
        !isPropertyName(i),
    )
}

function scopeOf(node: Node): Node {
  return (
    node.getFirstAncestor(
      (a) =>
        Node.isBlock(a) ||
        Node.isSourceFile(a) ||
        Node.isArrowFunction(a) ||
        Node.isFunctionDeclaration(a),
    ) ?? node.getSourceFile()
  )
}

function bindsOnlyResultKeys(pattern: Node): boolean {
  return (
    Node.isObjectBindingPattern(pattern) &&
    pattern
      .getElements()
      .every(
        (e) =>
          !e.getDotDotDotToken() &&
          RESULT_KEYS.has(
            (e.getPropertyNameNode() ?? e.getNameNode()).getText(),
          ),
      )
  )
}

/** Every use of one list item `name` reads only `id` / `doc` / `collection` / `relations`. */
function itemUsesAreSafe(scope: Node, name: Identifier): boolean {
  return referencesOf(scope, name.getText(), name).every((ref) => {
    const parent = ref.getParent()
    return (
      Node.isPropertyAccessExpression(parent) &&
      parent.getExpression() === ref &&
      RESULT_KEYS.has(parent.getName())
    )
  })
}

/** `items` (an expression for the list's items) is used only item by item, through result keys. */
function itemsUsesAreSafe(items: Node): boolean {
  const parent = items.getParent()
  if (!parent) return false
  if (
    Node.isPropertyAccessExpression(parent) &&
    parent.getExpression() === items
  ) {
    if (parent.getName() === 'length') return true
    const call = parent.getParent()
    if (
      !ITERATORS.has(parent.getName()) ||
      !Node.isCallExpression(call) ||
      call.getExpression() !== parent
    )
      return false
    const fn = call.getArguments()[0]
    if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn))
      return false
    const param = fn.getParameters()[0]?.getNameNode()
    if (!param) return true
    if (Node.isIdentifier(param)) return itemUsesAreSafe(fn, param)
    return bindsOnlyResultKeys(param)
  }
  if (
    Node.isElementAccessExpression(parent) &&
    parent.getExpression() === items
  ) {
    const access = parent.getParent()
    return (
      Node.isPropertyAccessExpression(access) &&
      access.getExpression() === parent &&
      RESULT_KEYS.has(access.getName())
    )
  }
  if (Node.isForOfStatement(parent) && parent.getExpression() === items) {
    const init = parent.getInitializer()
    if (!Node.isVariableDeclarationList(init)) return false
    const name = init.getDeclarations()[0]?.getNameNode()
    if (!name) return false
    if (Node.isIdentifier(name)) return itemUsesAreSafe(parent, name)
    return bindsOnlyResultKeys(name)
  }
  return false
}

/**
 * The top-level keys a list result (`node`, the awaited call) is read
 * through, or `null` when it is used in a way the new shape may not match
 * (passed or returned whole, or items read through other keys).
 */
function listKeysUsed(node: Node): Set<string> | null {
  let n: Node = node
  while (Node.isParenthesizedExpression(n.getParent())) n = n.getParentOrThrow()
  const parent = n.getParent()
  const keys = new Set<string>()
  const read = (key: string, items: Node | undefined): boolean => {
    keys.add(key)
    if (key === 'items') return items !== undefined && itemsUsesAreSafe(items)
    return key === 'total' || key === 'nextCursor'
  }
  if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === n) {
    return read(parent.getName(), parent) ? keys : null
  }
  if (!Node.isVariableDeclaration(parent)) return null
  const name = parent.getNameNode()
  const scope = scopeOf(parent)
  if (Node.isIdentifier(name)) {
    const ok = referencesOf(scope, name.getText(), name).every((ref) => {
      const access = ref.getParent()
      return (
        Node.isPropertyAccessExpression(access) &&
        access.getExpression() === ref &&
        read(access.getName(), access)
      )
    })
    return ok ? keys : null
  }
  if (!Node.isObjectBindingPattern(name)) return null
  const ok = name.getElements().every((e) => {
    if (e.getDotDotDotToken()) return false
    const key = (e.getPropertyNameNode() ?? e.getNameNode()).getText()
    if (key !== 'items') return read(key, undefined)
    keys.add(key)
    const local = e.getNameNode()
    if (!Node.isIdentifier(local)) return false
    return referencesOf(scope, local.getText(), local).every(itemsUsesAreSafe)
  })
  return ok ? keys : null
}

/** Written twice without a second side effect: names, member reads, literals, `publicContext()`, `systemContext('…')`. */
function isRepeatable(expr: Node): boolean {
  if (
    Node.isIdentifier(expr) ||
    Node.isThisExpression(expr) ||
    Node.isStringLiteral(expr) ||
    Node.isNoSubstitutionTemplateLiteral(expr) ||
    Node.isNumericLiteral(expr)
  )
    return true
  if (Node.isPropertyAccessExpression(expr))
    return isRepeatable(expr.getExpression())
  if (Node.isElementAccessExpression(expr)) {
    const arg = expr.getArgumentExpression()
    return !!arg && isRepeatable(expr.getExpression()) && isRepeatable(arg)
  }
  if (Node.isCallExpression(expr)) {
    const callee = expr.getExpression().getText()
    const args = expr.getArguments()
    if (callee === 'publicContext') return !args.length
    return (
      callee === 'systemContext' &&
      args.length === 1 &&
      (Node.isStringLiteral(args[0]) ||
        Node.isNoSubstitutionTemplateLiteral(args[0]))
    )
  }
  return false
}

/** A parenthesized `await x` for a position where `?? null` would misparse. */
function needsParens(node: Node): boolean {
  const parent = node.getParent()
  return !(
    Node.isVariableDeclaration(parent) ||
    Node.isReturnStatement(parent) ||
    Node.isParenthesizedExpression(parent) ||
    Node.isExpressionStatement(parent) ||
    Node.isPropertyAssignment(parent) ||
    Node.isArrayLiteralExpression(parent) ||
    Node.isArrowFunction(parent) ||
    (Node.isCallExpression(parent) &&
      parent.getArguments().includes(node as Expression))
  )
}

interface Rewrite {
  edit: TextEdit
  todos: Array<Todo>
  /** The verb the rewrite calls, to import. */
  verb: 'getAs' | 'listAs' | 'searchAs'
}

/** The new list bag, as edits to `bag`, or a reason to leave the call alone. */
function listBag(
  bag: ObjectLiteralExpression,
  todos: Array<Todo>,
): Array<TextEdit> | string {
  const edits: Array<TextEdit> = []
  let hasLimit = false
  let hasPopulate = false
  for (const prop of bag.getProperties()) {
    const name = propertyName(prop)
    if (!name) return 'options spread or computed: rewrite by hand'
    if (name === 'collections') {
      const value = propertyValue(prop)
      if (
        !Node.isArrayLiteralExpression(value) ||
        value.getElements().length !== 1 ||
        Node.isSpreadElement(value.getElements()[0])
      )
        return '`collections` with more than one name has no list equivalent'
      edits.push({
        start: prop.getStart(),
        end: prop.getEnd(),
        text: `collection: ${value.getElements()[0]!.getText()}`,
      })
      continue
    }
    if (!LIST_KEYS.has(name)) return `\`${name}\` has no list equivalent`
    if (name === 'where' && Node.isArrayLiteralExpression(propertyValue(prop)))
      return 'the array form of `where` has no list equivalent'
    if (name === 'populate') hasPopulate = true
    if (name === 'limit') {
      hasLimit = true
      const value = propertyValue(prop)
      if (Node.isNumericLiteral(value)) {
        if (value.getLiteralValue() > MAX_LIMIT)
          return `limit ${value.getText()} is above list’s maximum of ${MAX_LIMIT}`
      } else {
        todos.push('dynamicLimit')
      }
    }
  }
  if (!hasLimit) todos.push('limit')
  if (!hasPopulate) {
    const props = bag.getProperties()
    const last = props[props.length - 1]
    if (!last) {
      edits.push({
        start: bag.getStart(),
        end: bag.getEnd(),
        text: '{ populate: false }',
      })
    } else {
      const multiline = bag.getText().includes('\n')
      const sep = multiline
        ? `\n${indentAt(bag.getSourceFile(), last.getStart())}`
        : ' '
      edits.push({
        start: last.getEnd(),
        end: last.getEnd(),
        text: `,${sep}populate: false`,
      })
    }
  }
  return edits
}

function getBag(
  collection: string,
  key: 'id' | 'locator',
  value: string,
  populate: string | undefined,
  committed: boolean,
): string {
  const parts = [
    collection === 'collection' ? 'collection' : `collection: ${collection}`,
    value === key ? key : `${key}: ${value}`,
  ]
  if (committed) parts.push('staged: false')
  if (populate !== undefined) parts.push(`populate: ${populate}`)
  return `{ ${parts.join(', ')} }`
}

/** `readDocumentBySlug`'s `{ populate }` as get's `populate` text (`undefined`: the default, on). */
function slugPopulate(
  options: Expression | undefined,
): string | null | undefined {
  if (!options) return 'false'
  if (!Node.isObjectLiteralExpression(options)) return null
  let out: string | undefined = 'false'
  for (const prop of options.getProperties()) {
    if (propertyName(prop) !== 'populate') return null
    const value = propertyValue(prop)!.getText()
    out =
      value === 'true'
        ? undefined
        : value === 'false'
          ? 'false'
          : `${value} ?? false`
  }
  return out
}

function rewriteCall(
  call: CallExpression,
  kind: Kind,
  form:
    | { type: 'verb'; ctx: Expression | undefined; name: string }
    | { type: 'method'; handle: Expression; ctx: Expression | undefined },
  ctx: CodemodContext,
): Rewrite | undefined {
  const file = call.getSourceFile()
  const label = form.type === 'verb' ? form.name : `.${calleeName(call)}`
  const warn = (message: string) => ctx.warn(`${label}: ${message}`, call)
  const allArgs = call.getArguments() as Array<Expression>
  const args =
    form.type === 'verb' && VERBS[form.name]!.ctx ? allArgs.slice(1) : allArgs
  const ctxText = form.ctx?.getText() ?? 'publicContext()'
  const live = form.ctx ? isLiveContext(form.ctx, file) : true
  const todos: Array<Todo> = []
  const callee =
    form.type === 'verb'
      ? `${kind === 'list' ? 'listAs' : 'getAs'}(${ctxText}, `
      : `${form.handle.getText()}.${kind === 'list' ? 'list' : 'get'}(`

  if (kind === 'list') {
    const [bag, ...extra] = args
    if (extra.length) return void warn('unexpected arguments: rewrite by hand')
    const search = (): Rewrite => ({
      edit: {
        start: call.getStart(),
        end: call.getEnd(),
        text:
          form.type === 'verb'
            ? `searchAs(${[ctxText, ...args.map((a) => a.getText())].join(', ')})`
            : `${form.handle.getText()}.search(${args.map((a) => a.getText()).join(', ')})`,
      },
      todos: [],
      verb: 'searchAs',
    })
    let bagText = '{ populate: false }'
    if (bag) {
      if (!Node.isObjectLiteralExpression(bag)) return search()
      const edits = listBag(bag, todos)
      if (typeof edits === 'string') return search()
      bagText = rewrite(bag, edits)
    } else {
      todos.push('limit')
    }
    let consumer: Node = call
    if (Node.isAwaitExpression(call.getParent()))
      consumer = call.getParentOrThrow()
    const keys = listKeysUsed(consumer)
    if (!keys) todos.push('shape')
    else if (!keys.has('items') && !keys.has('nextCursor')) {
      const at = todos.indexOf('limit')
      if (at !== -1) todos.splice(at, 1)
    }
    return {
      edit: {
        start: call.getStart(),
        end: call.getEnd(),
        text: `${callee}${bagText})`,
      },
      todos,
      verb: 'listAs',
    }
  }

  const [collection, key, options, ...extra] = args
  if (!collection || !key || extra.length)
    return void warn('unexpected arguments: rewrite by hand')

  if (kind === 'slug') {
    const populate = slugPopulate(options)
    if (populate === null)
      return void warn(
        'options other than a literal `populate`: rewrite by hand',
      )
    const bag = (by: 'id' | 'locator') =>
      `${callee}${getBag(collection.getText(), by, key.getText(), populate, !live)})`
    const awaited = call.getParent()
    const repeatable =
      isRepeatable(key) &&
      (form.type === 'verb'
        ? !form.ctx || isRepeatable(form.ctx)
        : isRepeatable(form.handle))
    if (Node.isAwaitExpression(awaited) && repeatable) {
      const text = `(await ${bag('id')}) ?? (await ${bag('locator')})`
      return {
        edit: {
          start: awaited.getStart(),
          end: awaited.getEnd(),
          text: needsParens(awaited) ? `(${text})` : text,
        },
        todos,
        verb: 'getAs',
      }
    }
    todos.push('locator')
    return {
      edit: {
        start: call.getStart(),
        end: call.getEnd(),
        text: bag('locator'),
      },
      todos,
      verb: 'getAs',
    }
  }

  if (options)
    return void warn(
      'read options (`includeDeleted`) have no get equivalent: kept',
    )
  const awaited = call.getParent()
  if (!Node.isAwaitExpression(awaited))
    return void warn('read is not awaited: rewrite by hand')
  const read = `await ${callee}${getBag(collection.getText(), 'id', key.getText(), 'false', !live)})`
  const text = Node.isExpressionStatement(awaited.getParent())
    ? read
    : `(${read})?.doc ?? null`
  return {
    edit: {
      start: awaited.getStart(),
      end: awaited.getEnd(),
      text: needsParens(awaited) ? `(${text})` : text,
    },
    todos,
    verb: 'getAs',
  }
}

function calleeName(call: CallExpression): string {
  const callee = call.getExpression()
  return Node.isPropertyAccessExpression(callee)
    ? callee.getName()
    : callee.getText()
}

/** The `cmsAs(…)` call `receiver` is, or was assigned from in this file. */
function cmsAsCall(
  receiver: Node,
  cmsAsNames: Set<string>,
): CallExpression | undefined {
  const e = unwrap(receiver as Expression)
  const isCmsAs = (n: Node | undefined): n is CallExpression =>
    Node.isCallExpression(n) && cmsAsNames.has(n.getExpression().getText())
  if (isCmsAs(e)) return e
  if (!Node.isIdentifier(e)) return undefined
  const decl = e
    .getSourceFile()
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .find((d) => d.getName() === e.getText())
  const init = decl?.getInitializer()
  return init && isCmsAs(unwrap(init))
    ? (unwrap(init) as CallExpression)
    : undefined
}

function transform(file: SourceFile, ctx: CodemodContext): void {
  const bindings = findBindings(file, ctx)
  const imported = new Set(bindings.flatMap((b) => b.names))
  const cmsAsNames = new Set(imported.has('cmsAs') ? ['cmsAs'] : [])
  const edits: Array<TextEdit> = []
  const todosAt = new Map<Node, Set<Todo>>()
  const rewritten = new Map<Binding, Set<string>>()
  const needed = new Map<Binding, Set<string>>()
  const callees = new Set<Node>()

  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression()
    let result: Rewrite | undefined
    if (Node.isIdentifier(callee)) {
      const name = callee.getText()
      if (NO_EQUIVALENT.has(name) && bindingAt(bindings, name, call)) {
        ctx.warn(
          `${name}: removed, and its cross-collection \`preferred\` lookup has no get equivalent; see step 31 of docs/deployment/upgrading.md`,
          call,
        )
        continue
      }
      const verb = VERBS[name]
      if (!verb) continue
      const binding = bindingAt(bindings, name, call)
      if (!binding) continue
      const ctxArg = verb.ctx
        ? (call.getArguments()[0] as Expression)
        : undefined
      if (verb.ctx && !ctxArg) continue
      result = rewriteCall(
        call,
        verb.kind,
        { type: 'verb', ctx: ctxArg, name },
        ctx,
      )
      if (!result) continue
      callees.add(callee)
      const done = rewritten.get(binding) ?? new Set<string>()
      done.add(name)
      rewritten.set(binding, done)
      const add = needed.get(binding) ?? new Set<string>()
      add.add(result.verb)
      if (!verb.ctx) add.add('publicContext')
      needed.set(binding, add)
    } else if (Node.isPropertyAccessExpression(callee)) {
      const kind = METHODS[callee.getName()]
      if (!kind || !cmsAsNames.size) continue
      const handle = cmsAsCall(callee.getExpression(), cmsAsNames)
      if (!handle) continue
      result = rewriteCall(
        call,
        kind,
        {
          type: 'method',
          handle: callee.getExpression(),
          ctx: handle.getArguments()[1] as Expression | undefined,
        },
        ctx,
      )
      if (!result) continue
    } else {
      continue
    }
    edits.push(result.edit)
    if (result.todos.length) {
      const stmt = statementOf(call)
      const set = todosAt.get(stmt) ?? new Set<Todo>()
      for (const t of result.todos) {
        set.add(t)
        ctx.warn(`TODO: ${TODO[t]}`, call)
      }
      todosAt.set(stmt, set)
    }
  }
  if (!edits.length) return

  const nested = edits.filter((e) =>
    edits.some((o) => o !== e && o.start <= e.start && e.end <= o.end),
  )
  if (nested.length) {
    ctx.warn('nested read verbs: rewrite by hand')
    return
  }

  for (const [stmt, todos] of todosAt) {
    const pos = stmt.getStart()
    const indent = indentAt(file, pos)
    const text = [...todos]
      .map((t) => `// TODO(read-verbs): ${TODO[t]}\n${indent}`)
      .join('')
    const same = edits.find((e) => e.start === pos)
    if (same) same.text = text + same.text
    else edits.push({ start: pos, end: pos, text })
  }

  const stillUsed = new Set<string>()
  for (const id of file.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (callees.has(id) || isPropertyName(id)) continue
    if (
      id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) ||
      id.getFirstAncestorByKind(SyntaxKind.ObjectBindingPattern)
    )
      continue
    stillUsed.add(id.getText())
  }
  for (const b of bindings) {
    const done = rewritten.get(b)
    if (!done) continue
    const names = b.names.filter((n) => !done.has(n) || stillUsed.has(n))
    for (const n of needed.get(b) ?? []) {
      const elsewhere = bindings.some((o) => o !== b && o.names.includes(n))
      if (!names.includes(n) && !elsewhere) names.push(n)
    }
    edits.push({
      start: b.list.getStart(),
      end: b.list.getEnd(),
      text: `{ ${names.join(', ')} }`,
    })
  }
  applyEdits(file, edits)
}

export const readVerbsCodemod: Codemod = {
  name: 'read-verbs',
  description:
    'Older read verbs (`queryDocuments(As)`, `readDocument(As)`, `readDocumentBySlug(As)`, and the same `cmsAs` methods) → `list` / `search` / `get`, with TODO markers where the result or a default differs.',
  mightApply: (text) =>
    [...Object.keys(VERBS), ...NO_EQUIVALENT].some((verb) =>
      text.includes(`${verb}(`),
    ),
  transform,
}
