/**
 * `collections: { post: defineCollection({ name: 'post', … }) }` →
 * `collections: [defineCollection({ name: 'post', … })]`.
 *
 * Rewrites the `collections` of CMS configs (an object with `blockTypes`, or
 * the first argument of `defineCms` / `defineCmsConfig` / `createCms` /
 * `runWithCmsConfig` / `applyPlugins`) and plugins (`definePlugin`, or a
 * `CmsPlugin`-typed object). A `collections` that names a variable holding an
 * object literal, here or in an imported file, rewrites that variable.
 *
 * A collection object with no `name` gets the old key as its name; a key that
 * disagrees with `name` is reported, since the name is what now addresses
 * the collection. Anything else it can't rewrite safely is reported, not
 * guessed at.
 */
import { Node, SyntaxKind } from 'ts-morph'
import type {
  Expression,
  Identifier,
  ObjectLiteralExpression,
  SourceFile,
  VariableDeclaration,
} from 'ts-morph'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

const CONFIG_CALLS = new Set([
  'defineCms',
  'defineCmsConfig',
  'createCms',
  'runWithCmsConfig',
  'applyPlugins',
  'definePlugin',
])
const CONFIG_TYPES = /\b(CmsConfig|CmsPlugin)\b|typeof (defineCms|createCms)\b/

type Edits = Map<SourceFile, Array<TextEdit>>

function edit(edits: Edits, file: SourceFile, e: TextEdit) {
  const list = edits.get(file) ?? []
  list.push(e)
  edits.set(file, list)
}

function calleeName(node: Node): string | undefined {
  if (!Node.isCallExpression(node)) return undefined
  const callee = node.getExpression()
  if (Node.isIdentifier(callee)) return callee.getText()
  if (Node.isPropertyAccessExpression(callee)) return callee.getName()
  return undefined
}

/** Peel `as`, `satisfies`, `!` and parentheses off an expression. */
function unwrap(node: Node): Node {
  let current = node
  while (
    Node.isAsExpression(current) ||
    Node.isSatisfiesExpression(current) ||
    Node.isParenthesizedExpression(current) ||
    Node.isNonNullExpression(current)
  ) {
    current = current.getExpression()
  }
  return current
}

function isConfigObject(obj: ObjectLiteralExpression): boolean {
  if (obj.getProperty('blockTypes')) return true
  let outer: Node = obj
  let parent = obj.getParent()
  while (
    parent &&
    (Node.isAsExpression(parent) ||
      Node.isSatisfiesExpression(parent) ||
      Node.isParenthesizedExpression(parent))
  ) {
    if (
      !Node.isParenthesizedExpression(parent) &&
      CONFIG_TYPES.test(parent.getTypeNode()?.getText() ?? '')
    ) {
      return true
    }
    outer = parent
    parent = parent.getParent()
  }
  if (parent && Node.isCallExpression(parent)) {
    const name = calleeName(parent)
    if (name && CONFIG_CALLS.has(name) && parent.getArguments()[0] === outer) {
      return true
    }
  }
  if (
    parent &&
    Node.isVariableDeclaration(parent) &&
    CONFIG_TYPES.test(parent.getTypeNode()?.getText() ?? '')
  ) {
    return true
  }
  return isTypedAsConfig(obj)
}

/**
 * Whether the type checker sees `obj` as a CMS config or plugin, e.g. the
 * argument of a test helper taking `Partial<CmsConfig>`. Checks where the
 * `collections` property is declared rather than its type, so it holds both
 * before and after the upgrade.
 */
function isTypedAsConfig(obj: ObjectLiteralExpression): boolean {
  const type = obj.getContextualType()
  if (!type) return false
  const candidates = type.isUnion() ? type.getUnionTypes() : [type]
  return candidates.some((t) =>
    (t.getProperty('collections')?.getDeclarations() ?? []).some((d) => {
      const owner = d.getParent()
      return (
        Node.isInterfaceDeclaration(owner) &&
        /^(CmsConfig|CmsPlugin)$/.test(owner.getName())
      )
    }),
  )
}

function keyText(prop: Node): string | undefined {
  if (!Node.isPropertyAssignment(prop)) return undefined
  const nameNode = prop.getNameNode()
  if (Node.isIdentifier(nameNode)) return nameNode.getText()
  if (
    Node.isStringLiteral(nameNode) ||
    Node.isNoSubstitutionTemplateLiteral(nameNode)
  ) {
    return nameNode.getLiteralText()
  }
  return undefined
}

/** The object literal a collection value is written as, if any. */
function collectionLiteral(value: Node): ObjectLiteralExpression | undefined {
  const inner = unwrap(value)
  if (Node.isObjectLiteralExpression(inner)) return inner
  if (
    Node.isCallExpression(inner) &&
    calleeName(inner) === 'defineCollection'
  ) {
    const arg = inner.getArguments()[0]
    const lit = arg && unwrap(arg)
    if (lit && Node.isObjectLiteralExpression(lit)) return lit
  }
  return undefined
}

function indentOf(node: Node): string {
  const file = node.getSourceFile().getFullText()
  const lineStart = file.lastIndexOf('\n', node.getStart() - 1) + 1
  return /^[ \t]*/.exec(file.slice(lineStart))![0]
}

/**
 * The `name` a non-literal collection value carries: its literal type, or
 * the literal in the declaration it points at (for values typed `Collection`).
 */
function nameOf(value: Node): string | undefined {
  const type = value.getType().getProperty('name')?.getTypeAtLocation(value)
  if (type?.isStringLiteral()) return String(type.getLiteralValue())
  const inner = unwrap(value)
  const init = Node.isIdentifier(inner)
    ? declarationOf(inner)?.getInitializer()
    : undefined
  const lit = init && collectionLiteral(init)
  const prop = lit?.getProperty('name')
  const literal =
    prop && Node.isPropertyAssignment(prop)
      ? unwrap(prop.getInitializerOrThrow())
      : undefined
  return literal &&
    (Node.isStringLiteral(literal) ||
      Node.isNoSubstitutionTemplateLiteral(literal))
    ? literal.getLiteralText()
    : undefined
}

/**
 * Give a key-addressed collection literal its key as `name`, or report a key
 * that disagrees with the `name` it already has.
 */
function nameFromKey(
  key: string,
  value: Node,
  edits: Edits,
  ctx: CodemodContext,
): void {
  const lit = collectionLiteral(value)
  if (!lit) {
    const name = nameOf(value)
    if (name !== undefined && name !== key) {
      ctx.warn(
        `collection keyed "${key}" is named "${name}"; it is now addressed as "${name}"`,
        value,
      )
    }
    return
  }
  const nameProp = lit.getProperty('name')
  if (nameProp) {
    if (!Node.isPropertyAssignment(nameProp)) return
    const init = unwrap(nameProp.getInitializerOrThrow())
    if (
      (Node.isStringLiteral(init) ||
        Node.isNoSubstitutionTemplateLiteral(init)) &&
      init.getLiteralText() !== key
    ) {
      ctx.warn(
        `collection keyed "${key}" is named "${init.getLiteralText()}"; it is now addressed as "${init.getLiteralText()}"`,
        nameProp,
      )
    }
    return
  }
  const spreads = lit.getProperties().filter(Node.isSpreadAssignment)
  if (spreads.length) {
    const named = spreads.some((p) =>
      p.getExpression().getType().getProperty('name'),
    )
    if (!named)
      ctx.warn(
        `collection "${key}" has no literal \`name\`; check its spread supplies one`,
        lit,
      )
    return
  }
  const file = lit.getSourceFile()
  const first = lit.getProperties()[0]
  const text = `name: '${key}'`
  if (!first) {
    edit(edits, file, {
      start: lit.getStart(),
      end: lit.getEnd(),
      text: `{ ${text} }`,
    })
  } else if (lit.getText().includes('\n')) {
    edit(edits, file, {
      start: first.getStart(),
      end: first.getStart(),
      text: `${text},\n${indentOf(first)}`,
    })
  } else {
    edit(edits, file, {
      start: first.getStart(),
      end: first.getStart(),
      text: `${text}, `,
    })
  }
}

/** A spread inside a Record-form `collections`, as an array element. */
function spreadElement(
  expr: Expression,
  edits: Edits,
  ctx: CodemodContext,
  seen: Set<Node>,
): string {
  const inner = unwrap(expr)
  if (
    Node.isIdentifier(inner) &&
    convertDeclarationOf(inner, edits, ctx, seen, false)
  ) {
    return `...${expr.getText()}`
  }
  const text = expr.getText()
  if (/(getCmsConfig\(\)|\.config)\.collections$/.test(text)) {
    return `...Object.values(${text})`
  }
  ctx.warn(
    `spread \`...${text}\` kept as an array spread; check it is a collections array`,
    expr,
  )
  return `...${text}`
}

/** Rewrite a Record-form object literal of collections into an array literal. */
function convertObject(
  obj: ObjectLiteralExpression,
  edits: Edits,
  ctx: CodemodContext,
  seen: Set<Node>,
): boolean {
  const file = obj.getSourceFile()
  const props = obj.getProperties()
  const unsupported = props.find(
    (p) =>
      !(
        Node.isShorthandPropertyAssignment(p) ||
        Node.isSpreadAssignment(p) ||
        (Node.isPropertyAssignment(p) && keyText(p) !== undefined)
      ),
  )
  if (unsupported) {
    ctx.warn(
      '`collections` object has a computed key or method; rewrite it by hand',
      unsupported,
    )
    return false
  }
  const elements: Array<{ prop: Node; text: string; valueStart: number }> = []
  for (const p of props) {
    if (Node.isShorthandPropertyAssignment(p)) {
      nameFromKey(p.getName(), p.getNameNode(), edits, ctx)
      elements.push({ prop: p, text: p.getName(), valueStart: p.getStart() })
    } else if (Node.isSpreadAssignment(p)) {
      elements.push({
        prop: p,
        text: spreadElement(p.getExpression(), edits, ctx, seen),
        valueStart: p.getStart(),
      })
    } else if (Node.isPropertyAssignment(p)) {
      const value = p.getInitializerOrThrow()
      nameFromKey(keyText(p)!, value, edits, ctx)
      elements.push({
        prop: p,
        text: value.getText(),
        valueStart: value.getStart(),
      })
    }
  }

  const multiline = obj.getText().includes('\n')
  if (!multiline || !elements.length) {
    // Name insertions inside the values would overlap a whole-object rewrite;
    // single-line objects rarely hold literals, so rebuild only when none did.
    const inner = (edits.get(file) ?? []).filter(
      (e) => e.start >= obj.getStart() && e.end <= obj.getEnd(),
    )
    if (!inner.length) {
      edit(edits, file, {
        start: obj.getStart(),
        end: obj.getEnd(),
        text: `[${elements.map((e) => e.text).join(', ')}]`,
      })
      return true
    }
  }
  edit(edits, file, {
    start: obj.getStart(),
    end: obj.getStart() + 1,
    text: '[',
  })
  edit(edits, file, { start: obj.getEnd() - 1, end: obj.getEnd(), text: ']' })
  for (const e of elements) {
    if (Node.isSpreadAssignment(e.prop)) {
      edit(edits, file, {
        start: e.prop.getStart(),
        end: e.prop.getEnd(),
        text: e.text,
      })
    } else if (Node.isPropertyAssignment(e.prop)) {
      edit(edits, file, {
        start: e.prop.getStart(),
        end: e.valueStart,
        text: '',
      })
    }
  }
  return true
}

/** `Record<string, X>` → `ReadonlyArray<X>` on a rewritten variable's type. */
function retype(typeText: string): string | undefined {
  const m = /^(?:Readonly<)?Record<string,\s*([\s\S]+?)>(?:>)?$/.exec(
    typeText.trim(),
  )
  return m ? `ReadonlyArray<${m[1]}>` : undefined
}

/** The variable an identifier (or shorthand property) refers to, through imports. */
function declarationOf(id: Identifier): VariableDeclaration | undefined {
  const parent = id.getParent()
  let symbol = Node.isShorthandPropertyAssignment(parent)
    ? parent.getValueSymbol()
    : id.getSymbol()
  if (symbol?.isAlias()) symbol = symbol.getAliasedSymbol()
  return symbol
    ?.getDeclarations()
    .find((d): d is VariableDeclaration => Node.isVariableDeclaration(d))
}

/**
 * Rewrite the object literal a `collections` identifier points at. Returns
 * false (after warning) when the declaration isn't a rewritable literal.
 */
function convertDeclarationOf(
  id: Identifier,
  edits: Edits,
  ctx: CodemodContext,
  seen: Set<Node>,
  warnIfNot = true,
): boolean {
  const decl = declarationOf(id)
  const init = decl?.getInitializer()
  if (!decl || !init) {
    if (warnIfNot) {
      ctx.warn(
        `\`collections: ${id.getText()}\` — can't find its declaration; make it an array by hand`,
        id,
      )
    }
    return false
  }
  return convertVariable(
    decl,
    init,
    edits,
    ctx,
    seen,
    warnIfNot ? id : undefined,
  )
}

function convertVariable(
  decl: VariableDeclaration,
  init: Expression,
  edits: Edits,
  ctx: CodemodContext,
  seen: Set<Node>,
  warnAt?: Identifier,
): boolean {
  if (seen.has(decl)) return true
  const inner = unwrap(init)
  if (Node.isArrayLiteralExpression(inner)) return true
  if (!Node.isObjectLiteralExpression(inner)) {
    if (warnAt) {
      ctx.warn(
        `\`${warnAt.getText()}\` is not an object literal; make it a collections array by hand`,
        decl,
      )
    }
    return false
  }
  seen.add(decl)
  const file = decl.getSourceFile()
  for (const node of [
    decl.getTypeNode(),
    init.isKind(SyntaxKind.SatisfiesExpression)
      ? init.getTypeNode()
      : undefined,
  ]) {
    if (!node) continue
    const next = retype(node.getText())
    if (next)
      edit(edits, file, {
        start: node.getStart(),
        end: node.getEnd(),
        text: next,
      })
    else if (
      !/^const$/.test(node.getText()) &&
      !COLLECTIONS_TYPE.test(node.getText())
    ) {
      ctx.warn(
        `\`${decl.getName()}\` is typed \`${node.getText()}\`; retype it as an array`,
        node,
      )
    }
  }
  if (!convertObject(inner, edits, ctx, seen)) return false

  for (const ref of decl.findReferencesAsNodes()) {
    if (ref === decl.getNameNode()) continue
    const parent = ref.getParent()
    if (
      parent &&
      ((Node.isPropertyAccessExpression(parent) &&
        parent.getExpression() === ref) ||
        (Node.isElementAccessExpression(parent) &&
          parent.getExpression() === ref) ||
        Node.isTypeQuery(parent) ||
        (Node.isCallExpression(parent) &&
          /^Object\.(keys|entries)$/.test(parent.getExpression().getText())))
    ) {
      ctx.warn(
        `\`${ref.getText()}\` is now an array; index it by name another way`,
        ref,
      )
    }
  }
  return true
}

const COLLECTIONS_TYPE = /\bCmsConfig\[['"]collections['"]\]$/
const COLLECTION_ELEMENT_TYPE =
  /(\bCmsConfig\[['"]collections['"]\])\[string\]/g

function transform(file: SourceFile, ctx: CodemodContext): void {
  const edits: Edits = new Map()
  const seen = new Set<Node>()
  for (const t of file.getDescendantsOfKind(SyntaxKind.IndexedAccessType)) {
    const text = t.getText()
    if (/^CmsConfig\[['"]collections['"]\]\[string\]$/.test(text)) {
      edit(edits, file, {
        start: t.getStart(),
        end: t.getEnd(),
        text: text.replace(COLLECTION_ELEMENT_TYPE, '$1[number]'),
      })
    }
  }
  for (const decl of file.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    const init = decl.getInitializer()
    if (init && COLLECTIONS_TYPE.test(decl.getTypeNode()?.getText() ?? '')) {
      convertVariable(decl, init, edits, ctx, seen)
    }
  }
  for (const obj of file.getDescendantsOfKind(
    SyntaxKind.ObjectLiteralExpression,
  )) {
    const prop = obj.getProperty('collections')
    if (!prop || !isConfigObject(obj)) continue
    if (Node.isShorthandPropertyAssignment(prop)) {
      convertDeclarationOf(prop.getNameNode(), edits, ctx, seen)
      continue
    }
    if (!Node.isPropertyAssignment(prop)) continue
    const value = unwrap(prop.getInitializerOrThrow())
    if (Node.isObjectLiteralExpression(value)) {
      convertObject(value, edits, ctx, seen)
    } else if (Node.isIdentifier(value)) {
      convertDeclarationOf(value, edits, ctx, seen)
    } else if (
      !Node.isArrayLiteralExpression(value) &&
      !Node.isIdentifier(value) &&
      value.getText() !== 'undefined'
    ) {
      ctx.warn(
        `\`collections: ${value.getText().split('\n')[0]}\` — check it is an array`,
        value,
      )
    }
  }
  for (const [target, list] of edits) applyEdits(target, list)
}

export const collectionsArray: Codemod = {
  name: 'collections-array',
  description:
    'defineCms({ collections: { post: … } }) → defineCms({ collections: [post] })',
  mightApply: (text) => text.includes('collections'),
  transform,
}
