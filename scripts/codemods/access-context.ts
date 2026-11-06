/**
 * The deprecated read verbs → their `…As(ctx, …)` forms, with the context
 * the old call meant spelled out:
 *
 * - `{ session: s }` → `accessContext({ session: s, mode: 'edit' })`, or
 *   `mode` left at `live` with `publishedOnly: true`, plus any `publicRead`;
 * - `publishedOnly: true` without a session → `publicContext()`;
 * - nothing → `systemContext(reason)`, the trusted read the call used to be.
 *   The reason is `'test'` in tests; elsewhere the call is reported so a
 *   read that serves visitors can switch to `publicContext()` or the
 *   request's context.
 *
 * `session` / `publishedOnly` / `publicRead` are dropped from the options,
 * and positional sessions (`findReferences`, `listTranslations`,
 * `populateRelations`) become the context. Calls are rewritten only for
 * verbs imported from `@tanstack/cms-core/server` (or core's own `server`
 * module, relatively), statically or as `await import(…)` destructuring.
 * Options passed by reference, spreads and namespace imports are reported.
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

interface Verb {
  /** Index of the options object carrying `session` / `publishedOnly`. */
  options?: number
  /** The options object is required, so an emptied one stays `{}`. */
  required?: boolean
  /** Index of a positional session argument. */
  session?: number
}

const VERBS: Record<string, Verb> = {
  queryDocuments: { options: 0 },
  groupDocuments: { options: 1, required: true },
  queryDocumentSummaries: { options: 0, required: true },
  listDocuments: { options: 1 },
  readDocument: {},
  readDocumentWithPending: {},
  readSingleton: { options: 1 },
  readDocumentBySlug: { options: 2 },
  findDocumentBySlug: { options: 1 },
  populateRelations: { options: 2, session: 2 },
  findReferences: { session: 3 },
  listTranslations: { session: 2 },
  listRevisions: {},
}
const LEGACY_KEYS = new Set(['session', 'publishedOnly', 'publicRead'])
/** Removed with the ambient session; each use needs a hand rewrite. */
const REMOVED = new Set(['runWithSession', 'currentSession'])
const BUILDERS = ['accessContext', 'publicContext', 'systemContext'] as const
type Builder = (typeof BUILDERS)[number]

const SERVER_SPECIFIER =
  /^(@tanstack\/cms-core\/server|\.{1,2}(\/[\w.-]+)*\/server(\/store(\/(read|query|revisions))?)?)$/
const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)(tests?|__tests__|bench)\/)/

interface Binding {
  /** The import's `{ … }` (or the destructuring pattern) to rewrite. */
  list: Node
  names: Array<string>
  /** Where the names are in scope: the file, or the destructuring's block. */
  scope: Node
}

function isServerImportCall(node: Node | undefined): node is CallExpression {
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

function warnRemoved(name: string, node: Node, ctx: CodemodContext): void {
  if (!REMOVED.has(name)) return
  ctx.warn(
    `${name} is removed: pass the session, or an access context, to each call by hand`,
    node,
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
      warnRemoved(spec.getName(), spec, ctx)
    }
    const list = named[0]!.getParentOrThrow()
    out.push({ list, names: named.map((n) => n.getText()), scope: file })
  }
  for (const v of file.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const pattern = v.getNameNode()
    if (!Node.isObjectBindingPattern(pattern)) continue
    if (!isServerImportCall(v.getInitializer())) continue
    for (const e of pattern.getElements()) {
      warnRemoved(
        (e.getPropertyNameNode() ?? e.getNameNode()).getText(),
        e,
        ctx,
      )
    }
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

function localVerbs(bindings: ReadonlyArray<Binding>): Set<string> {
  const out = new Set<string>()
  for (const b of bindings) {
    for (const name of b.names) if (VERBS[name]) out.add(name)
  }
  return out
}

function propertyName(prop: Node): string | undefined {
  if (
    Node.isPropertyAssignment(prop) ||
    Node.isShorthandPropertyAssignment(prop)
  ) {
    return prop.getName()
  }
  return undefined
}

function propertyValue(prop: Node): string {
  if (Node.isShorthandPropertyAssignment(prop)) return prop.getName()
  if (Node.isPropertyAssignment(prop)) {
    return prop.getInitializerOrThrow().getText()
  }
  return prop.getText()
}

interface Legacy {
  session?: string
  /** `true`, `false`, or an expression. */
  publishedOnly?: string
  publicRead?: string
  /** The options object without the legacy keys, or `null` if emptied. */
  rest: string | null
  changed: boolean
}

function splitOptions(
  obj: ObjectLiteralExpression,
  ctx: CodemodContext,
): Legacy {
  const legacy: Legacy = { rest: null, changed: false }
  const kept: Array<string> = []
  for (const prop of obj.getProperties()) {
    const name = propertyName(prop)
    if (name && LEGACY_KEYS.has(name)) {
      legacy[name as 'session' | 'publishedOnly' | 'publicRead'] =
        propertyValue(prop)
      legacy.changed = true
      continue
    }
    if (Node.isSpreadAssignment(prop)) {
      ctx.warn(
        'options spread: check it for session / publishedOnly / publicRead',
        prop,
      )
    }
    kept.push(prop.getText())
  }
  legacy.rest = legacy.changed
    ? kept.length
      ? `{ ${kept.join(', ')} }`
      : null
    : obj.getText()
  return legacy
}

function looksLikeSession(expr: Expression): boolean {
  return (
    /session/i.test(expr.getText()) && !Node.isObjectLiteralExpression(expr)
  )
}

function modeFor(publishedOnly: string | undefined): string | undefined {
  if (publishedOnly === undefined || publishedOnly === 'false') return `'edit'`
  if (publishedOnly === 'true') return undefined
  return `${publishedOnly} ? 'live' : 'edit'`
}

function contextFor(
  legacy: Pick<Legacy, 'session' | 'publishedOnly' | 'publicRead'>,
  reason: string,
  used: Set<Builder>,
  warn: (message: string) => void,
): string {
  if (legacy.session !== undefined) {
    used.add('accessContext')
    const parts = [
      legacy.session === 'session' ? 'session' : `session: ${legacy.session}`,
    ]
    const mode = modeFor(legacy.publishedOnly)
    if (mode) parts.push(`mode: ${mode}`)
    if (legacy.publicRead !== undefined && legacy.publicRead !== 'false') {
      parts.push(
        legacy.publicRead === 'true'
          ? 'publicRead: true'
          : `publicRead: ${legacy.publicRead}`,
      )
    }
    return `accessContext({ ${parts.join(', ')} })`
  }
  if (legacy.publishedOnly === 'true') {
    used.add('publicContext')
    return 'publicContext()'
  }
  used.add('systemContext')
  if (legacy.publishedOnly !== undefined && legacy.publishedOnly !== 'false') {
    warn(
      'publishedOnly is not a literal: kept as a system read in that mode; use publicContext() if this serves visitors',
    )
    return `systemContext(${reason}, { mode: ${legacy.publishedOnly} ? 'live' : 'edit' })`
  }
  if (reason !== `'test'`) {
    warn(
      'unscoped read kept as systemContext(…): use publicContext() or the request’s context if it serves visitors',
    )
  }
  return `systemContext(${reason})`
}

function rewriteCall(
  call: CallExpression,
  name: string,
  reason: string,
  used: Set<Builder>,
  ctx: CodemodContext,
): string {
  const verb = VERBS[name]!
  const args = call.getArguments() as Array<Expression>
  const texts: Array<string | null> = args.map((a) => a.getText())
  const warn = (message: string) => ctx.warn(`${name}: ${message}`, call)
  let legacy: Pick<Legacy, 'session' | 'publishedOnly' | 'publicRead'> = {}

  if (verb.session !== undefined && args[verb.session]) {
    const arg = args[verb.session]!
    if (verb.options !== verb.session || looksLikeSession(arg)) {
      legacy = { session: arg.getText() }
      texts[verb.session] = null
    }
  }
  if (
    verb.options !== undefined &&
    args[verb.options] &&
    texts[verb.options] !== null
  ) {
    const arg = args[verb.options]!
    if (Node.isObjectLiteralExpression(arg)) {
      const split = splitOptions(arg, ctx)
      legacy = split
      texts[verb.options] = split.rest ?? (verb.required ? '{}' : null)
    } else {
      warn(
        'options passed by reference: check them for session / publishedOnly / publicRead',
      )
    }
  }
  while (texts.length && texts[texts.length - 1] === null) texts.pop()
  const kept = texts.map((t) => t ?? 'undefined')
  const context = contextFor(legacy, reason, used, warn)
  return `${name}As(${[context, ...kept].join(', ')})`
}

/** Names already in scope where `binding`'s names are. */
function namesInScope(
  file: SourceFile,
  bindings: ReadonlyArray<Binding>,
  binding: Binding,
): Set<string> {
  const out = new Set<string>()
  for (const decl of file.getImportDeclarations()) {
    for (const n of decl.getNamedImports()) {
      out.add(n.getAliasNode()?.getText() ?? n.getName())
    }
  }
  for (const b of bindings) {
    if (
      !contains(b.scope, binding.scope) ||
      !Node.isObjectBindingPattern(b.list)
    )
      continue
    for (const e of b.list.getElements()) out.add(e.getName())
  }
  return out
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

function contains(outer: Node, inner: Node): boolean {
  return outer.getPos() <= inner.getPos() && inner.getEnd() <= outer.getEnd()
}

/** The innermost binding that brings `name` into scope at `node`. */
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

function transform(file: SourceFile, ctx: CodemodContext): void {
  const bindings = findBindings(file, ctx)
  const verbs = localVerbs(bindings)
  if (!verbs.size) return
  const reason = TEST_FILE.test(file.getFilePath().replace(/\\/g, '/'))
    ? `'test'`
    : `'access-context codemod: was an unscoped read'`
  const used = new Map<Binding, Set<Builder>>()
  const rewritten = new Map<Binding, Set<string>>()
  const callees = new Set<Identifier>()
  const edits: Array<TextEdit> = []

  const calls = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((c) => {
      const callee = c.getExpression()
      return (
        Node.isIdentifier(callee) &&
        verbs.has(callee.getText()) &&
        bindingAt(bindings, callee.getText(), c) !== undefined
      )
    })
  const outermost = calls.filter(
    (c) => !calls.some((o) => o !== c && contains(o, c)),
  )
  for (const call of calls) {
    if (!outermost.includes(call)) {
      ctx.warn('nested legacy read: rewrite by hand', call)
    }
  }
  for (const call of outermost) {
    const callee = call.getExpression() as Identifier
    const name = callee.getText()
    const binding = bindingAt(bindings, name, call)!
    const builders = used.get(binding) ?? new Set<Builder>()
    used.set(binding, builders)
    edits.push({
      start: call.getStart(),
      end: call.getEnd(),
      text: rewriteCall(call, name, reason, builders, ctx),
    })
    const names = rewritten.get(binding) ?? new Set<string>()
    names.add(name)
    rewritten.set(binding, names)
    callees.add(callee)
  }
  if (!edits.length) return

  const stillUsed = new Map<Binding, Set<string>>()
  for (const id of file.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const text = id.getText()
    if (!verbs.has(text) || callees.has(id) || isPropertyName(id)) continue
    if (
      id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration) ||
      id.getFirstAncestorByKind(SyntaxKind.ObjectBindingPattern)
    )
      continue
    const binding = bindingAt(bindings, text, id)
    if (!binding) continue
    const names = stillUsed.get(binding) ?? new Set<string>()
    names.add(text)
    stillUsed.set(binding, names)
  }
  for (const b of bindings) {
    const done = rewritten.get(b)
    if (!done) continue
    const existing = namesInScope(file, bindings, b)
    const keep = stillUsed.get(b) ?? new Set<string>()
    const names = b.names.filter((n) => !done.has(n) || keep.has(n))
    for (const builder of BUILDERS) {
      if (used.get(b)?.has(builder) && !existing.has(builder))
        names.push(builder)
    }
    for (const n of done) {
      if (!existing.has(`${n}As`)) names.push(`${n}As`)
    }
    edits.push({
      start: b.list.getStart(),
      end: b.list.getEnd(),
      text: `{ ${[...new Set(names)].join(', ')} }`,
    })
  }
  applyEdits(file, edits)
}

export const accessContextCodemod: Codemod = {
  name: 'access-context',
  description:
    'Deprecated read verbs → `…As(ctx, …)`, with session / publishedOnly / publicRead turned into the access context.',
  mightApply: (text) =>
    /\bserver\b/.test(text) &&
    (Object.keys(VERBS).some((verb) => text.includes(`${verb}(`)) ||
      [...REMOVED].some((name) => text.includes(name))),
  transform,
}
