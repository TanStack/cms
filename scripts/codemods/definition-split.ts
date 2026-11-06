/**
 * Split an app's CMS config into a light definition and the runtime config
 * that extends it, and plugins into their definition and runtime parts.
 *
 * - `cms.config.*`: the `defineCms({ … })` call's `collections`, `admin`, and
 *   `plugins` move to a new `cms.definition.*` beside it, as
 *   `defineCmsDefinition({ … })`, together with the same-file declarations
 *   and imports they use (core helpers come from
 *   `@tanstack/cms-core/definition`). The call becomes
 *   `defineCms(definition, { …rest })`, and `Register`'s `cms: typeof cms`
 *   becomes `typeof definition`.
 * - Anywhere: a flat `definePlugin({ name, collections, ops, … })` becomes
 *   `definePlugin({ definition: definePluginDefinition({ name, collections }),
 *   runtime: { ops } })`. Calls under `@ts-expect-error` are left alone.
 *
 * It doesn't follow imports: a collection module that imports server code
 * still fails `pnpm test:definitions`, and its server-bound hooks and access
 * move to the runtime config's `collections: { name: { hooks, access } }` by
 * hand. Code it can't move safely (a definition key that reads a local of the
 * function around `defineCms`, a spread argument) is reported instead.
 */
import { basename, dirname, join } from 'node:path'
import { Node, SyntaxKind } from 'ts-morph'
import { applyEdits } from './lib/harness'
import type {
  CallExpression,
  Identifier,
  ImportDeclaration,
  ObjectLiteralElementLike,
  SourceFile,
  Statement,
  Symbol as MorphSymbol,
} from 'ts-morph'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

const CORE = '@tanstack/cms-core'
const DEFINITION_ENTRY = '@tanstack/cms-core/definition'

/** Values `@tanstack/cms-core/definition` exports (kept in sync by a test). */
export const DEFINITION_VALUES: ReadonlySet<string> = new Set([
  'CMS_ROUTE_KEYS',
  'SHADOWED_LOCATORS_KEY',
  'assetField',
  'defineBlock',
  'defineCmsDefinition',
  'defineCollection',
  'defineFieldType',
  'defineInterfaceCollection',
  'definePluginDefinition',
  'isBuiltInFieldType',
  'isCmsDefinition',
  'isSafeRedirectTarget',
  'normalizePublicPrefix',
  'redirectsCollection',
  'seoField',
])

/** Types `@tanstack/cms-core/definition` exports (kept in sync by a test). */
export const DEFINITION_TYPES: ReadonlySet<string> = new Set([
  'AccessRule',
  'AccessRuleContext',
  'AssetFieldOptions',
  'AssetMediaKind',
  'Block',
  'BlockType',
  'BuiltInFieldType',
  'ChangeHookArgs',
  'CmsAdminConfig',
  'CmsAdminNavItem',
  'CmsDefinition',
  'CmsDefinitionCollection',
  'CmsDefinitionConfig',
  'CmsPluginDefinition',
  'CmsPluginRoute',
  'CmsRouteKey',
  'CmsRouteSurface',
  'Collection',
  'CollectionAccess',
  'CollectionAction',
  'CollectionAdmin',
  'CollectionHooks',
  'ContentMigration',
  'CustomFieldTypes',
  'DefineCollectionInput',
  'Doc',
  'Field',
  'FieldAccess',
  'FieldCellProps',
  'FieldCondition',
  'FieldFacet',
  'FieldInputProps',
  'FieldOption',
  'FieldType',
  'FieldTypeDefinition',
  'FieldValidator',
  'FieldValidatorFn',
  'InferBlock',
  'InferDoc',
  'InferDocFromFields',
  'InferFieldValue',
  'JsonValue',
  'LocatorInput',
  'LocatorStrategy',
  'Permission',
  'ShadowedLocators',
  'StandardSchemaV1',
  'SystemMetadata',
])

const CONFIG_FILE = /^cms\.config\.([cm]?[jt]sx?)$/
const DEFINITION_KEYS = ['collections', 'admin', 'plugins']
const PLUGIN_DEFINITION_KEYS = [
  'name',
  'collections',
  'adminNav',
  'routes',
  'adminRoutes',
]

/** The core export `id` names, when it's imported from `@tanstack/cms-core`. */
function coreImportName(id: Node): string | undefined {
  if (!Node.isIdentifier(id)) return undefined
  for (const decl of id.getSymbol()?.getDeclarations() ?? []) {
    if (!Node.isImportSpecifier(decl)) continue
    if (decl.getImportDeclaration().getModuleSpecifierValue() !== CORE) continue
    return decl.getName()
  }
  return undefined
}

function isCoreCall(call: CallExpression, name: string): boolean {
  return coreImportName(call.getExpression()) === name
}

function underTsExpectError(node: Node): boolean {
  const text = node.getSourceFile().getFullText()
  const lineStart = text.lastIndexOf('\n', node.getStart() - 1)
  const prevStart = text.lastIndexOf('\n', lineStart - 1)
  return /@ts-(expect-error|ignore)/.test(text.slice(prevStart + 1, lineStart))
}

function propName(p: ObjectLiteralElementLike): string | undefined {
  if (
    Node.isPropertyAssignment(p) ||
    Node.isShorthandPropertyAssignment(p) ||
    Node.isMethodDeclaration(p)
  ) {
    return p.getName()
  }
  return undefined
}

function lineIndent(node: Node): string {
  const text = node.getSourceFile().getFullText()
  const start = node.getStartLinePos()
  return /^[ \t]*/.exec(text.slice(start))![0]
}

/** `text` (a node starting at `from` indentation) re-indented to `to`. */
function reindent(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return to + line
      if (!line.trim()) return ''
      return to + (line.startsWith(from) ? line.slice(from.length) : line)
    })
    .join('\n')
}

/** Properties re-indented to `indent`, with the comments above each. */
function block(
  props: ReadonlyArray<ObjectLiteralElementLike>,
  indent: string,
): string {
  return props
    .map((p) => {
      const text = p
        .getSourceFile()
        .getFullText()
        .slice(p.getPos(), p.getEnd())
        .trimStart()
      return `${reindent(text, lineIndent(p), indent)},`
    })
    .join('\n')
}

// --- definePlugin({ name, … }) → definePlugin({ definition, runtime }) -----

function splitPlugins(file: SourceFile, ctx: CodemodContext): void {
  const edits: Array<TextEdit> = []
  let importFrom: ImportDeclaration | undefined
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!isCoreCall(call, 'definePlugin') || underTsExpectError(call)) continue
    const arg = call.getArguments()[0]
    if (!arg) continue
    if (!Node.isObjectLiteralExpression(arg)) {
      if (!Node.isIdentifier(arg)) {
        ctx.warn(
          "definePlugin's argument isn't an object literal; split it into { definition, runtime } by hand",
          arg,
        )
      }
      continue
    }
    if (arg.getProperty('definition')) continue
    const props = arg.getProperties()
    if (props.some((p) => propName(p) === undefined)) {
      ctx.warn(
        'definePlugin spreads an object; split it into { definition, runtime } by hand',
        arg,
      )
      continue
    }
    const definition = props.filter((p) =>
      PLUGIN_DEFINITION_KEYS.includes(propName(p)!),
    )
    const runtime = props.filter(
      (p) => !PLUGIN_DEFINITION_KEYS.includes(propName(p)!),
    )
    const base = lineIndent(call)
    const inner = `${base}    `
    const parts = [
      `${base}  definition: definePluginDefinition({\n${block(definition, inner)}\n${base}  }),`,
    ]
    if (runtime.length) {
      parts.push(`${base}  runtime: {\n${block(runtime, inner)}\n${base}  },`)
    }
    edits.push({
      start: arg.getStart(),
      end: arg.getEnd(),
      text: `{\n${parts.join('\n')}\n${base}}`,
    })
    importFrom ??= (call.getExpression() as Identifier)
      .getSymbol()
      ?.getDeclarations()
      .find((d) => Node.isImportSpecifier(d))
      ?.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)
  }
  if (!edits.length) return
  if (
    importFrom &&
    !importFrom
      .getNamedImports()
      .some((s) => s.getName() === 'definePluginDefinition')
  ) {
    const named = importFrom.getNamedImports()
    const last = named[named.length - 1]!
    edits.push({
      start: last.getEnd(),
      end: last.getEnd(),
      text: ', definePluginDefinition',
    })
  }
  applyEdits(file, edits)
}

// --- cms.config.* → cms.definition.* + defineCms(definition, runtime) -------

interface ImportUse {
  decl: ImportDeclaration
  /** Local names this file's moved code uses from `decl`. */
  names: Set<string>
}

const MOVABLE = new Set([
  SyntaxKind.VariableStatement,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.EnumDeclaration,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.InterfaceDeclaration,
])

function topLevel(node: Node): Statement | undefined {
  let at: Node | undefined = node
  while (at && !Node.isSourceFile(at.getParent())) at = at.getParent()
  return at as Statement | undefined
}

function within(node: Node, outer: Node): boolean {
  return node.getStart() >= outer.getPos() && node.getEnd() <= outer.getEnd()
}

/** The symbol an identifier (or a shorthand property's value) refers to. */
function referenced(node: Node): MorphSymbol | undefined {
  if (Node.isShorthandPropertyAssignment(node)) return node.getValueSymbol()
  if (!Node.isIdentifier(node)) return undefined
  if (Node.isShorthandPropertyAssignment(node.getParent())) return undefined
  return node.getSymbol()
}

function declaredNames(stmt: Statement): Array<Identifier> {
  if (Node.isVariableStatement(stmt)) {
    return stmt
      .getDeclarations()
      .flatMap((d) =>
        Node.isIdentifier(d.getNameNode())
          ? [d.getNameNode() as Identifier]
          : d.getNameNode().getDescendantsOfKind(SyntaxKind.Identifier),
      )
  }
  const name = (
    stmt as Statement & { getNameNode?: () => Node | undefined }
  ).getNameNode?.()
  return name && Node.isIdentifier(name) ? [name] : []
}

function importLocalNames(decl: ImportDeclaration): Array<string> {
  return [
    ...(decl.getDefaultImport() ? [decl.getDefaultImport()!.getText()] : []),
    ...(decl.getNamespaceImport()
      ? [decl.getNamespaceImport()!.getText()]
      : []),
    ...decl
      .getNamedImports()
      .map((s) => s.getAliasNode()?.getText() ?? s.getName()),
  ]
}

interface Style {
  quote: string
  semi: string
}

function styleOf(file: SourceFile): Style {
  const first = file.getImportDeclarations()[0]
  return {
    quote: first?.getModuleSpecifier().getText().startsWith('"') ? '"' : "'",
    semi: first?.getText().trimEnd().endsWith(';') ? ';' : '',
  }
}

/** An import declaration's text keeping only `keep` (by local name). */
function printImport(
  decl: ImportDeclaration,
  keep: (local: string) => boolean,
  style: Style,
  moduleOverride?: string,
): string | undefined {
  const typeOnly = decl.isTypeOnly()
  const parts: Array<string> = []
  const def = decl.getDefaultImport()?.getText()
  if (def && keep(def)) parts.push(def)
  const ns = decl.getNamespaceImport()?.getText()
  if (ns && keep(ns)) parts.push(`* as ${ns}`)
  const named = decl
    .getNamedImports()
    .filter((s) => keep(s.getAliasNode()?.getText() ?? s.getName()))
    .map((s) => s.getText())
  if (named.length) parts.push(`{ ${named.join(', ')} }`)
  if (!parts.length) return undefined
  const from = moduleOverride ?? decl.getModuleSpecifierValue()
  return `import ${typeOnly ? 'type ' : ''}${parts.join(', ')} from ${style.quote}${from}${style.quote}${style.semi}`
}

/** Whether a spread could hold `collections`, `admin`, or `plugins`. */
function mayCarryDefinitionKeys(expr: Node): boolean {
  if (Node.isParenthesizedExpression(expr)) {
    return mayCarryDefinitionKeys(expr.getExpression())
  }
  if (Node.isConditionalExpression(expr)) {
    return (
      mayCarryDefinitionKeys(expr.getWhenTrue()) ||
      mayCarryDefinitionKeys(expr.getWhenFalse())
    )
  }
  if (Node.isObjectLiteralExpression(expr)) {
    return expr
      .getProperties()
      .some(
        (p) =>
          DEFINITION_KEYS.includes(propName(p) ?? '') ||
          (Node.isSpreadAssignment(p) &&
            mayCarryDefinitionKeys(p.getExpression())),
      )
  }
  return true
}

function splitConfig(file: SourceFile, ctx: CodemodContext): void {
  const match = CONFIG_FILE.exec(file.getBaseName())
  if (!match) return
  const calls = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((c) => isCoreCall(c, 'defineCms'))
  if (!calls.length) return
  if (calls.length > 1) {
    ctx.warn('more than one defineCms call; split the config by hand', calls[1])
    return
  }
  const call = calls[0]!
  const args = call.getArguments()
  if (args.length !== 1) return
  const obj = args[0]!
  if (!Node.isObjectLiteralExpression(obj)) {
    ctx.warn(
      "defineCms's argument isn't an object literal; split it into cms.definition.ts by hand",
      obj,
    )
    return
  }
  const moved = obj
    .getProperties()
    .filter((p) => DEFINITION_KEYS.includes(propName(p) ?? ''))
  if (!moved.some((p) => propName(p) === 'collections')) {
    ctx.warn(
      'defineCms has no `collections` of its own; split the config by hand',
      obj,
    )
    return
  }
  if (
    file
      .getImportDeclarations()
      .some((d) => importLocalNames(d).includes('definition')) ||
    file
      .getStatements()
      .some((s) => declaredNames(s).some((n) => n.getText() === 'definition'))
  ) {
    ctx.warn('the config already declares `definition`; split it by hand', call)
    return
  }
  if (
    obj
      .getProperties()
      .some(
        (p) =>
          Node.isSpreadAssignment(p) &&
          mayCarryDefinitionKeys(p.getExpression()),
      )
  ) {
    ctx.warn(
      "defineCms spreads an object; check it doesn't carry collections, admin, or plugins",
      obj,
    )
  }

  const callStatement = topLevel(call)
  const fn = call.getFirstAncestor((n) => Node.isFunctionLikeDeclaration(n))
  const statements = new Set<Statement>()
  const imports = new Map<ImportDeclaration, ImportUse>()
  let blocked: { name: string; node: Node } | undefined

  const visit = (root: Node, own: Node) => {
    const check = (node: Node) => {
      const symbol = referenced(node)
      if (!symbol) return
      for (const decl of symbol.getDeclarations()) {
        if (decl.getSourceFile() !== file || within(decl, own)) continue
        const importDecl = decl.getFirstAncestorByKind(
          SyntaxKind.ImportDeclaration,
        )
        if (importDecl) {
          const use = imports.get(importDecl) ?? {
            decl: importDecl,
            names: new Set<string>(),
          }
          use.names.add(symbol.getName())
          imports.set(importDecl, use)
          continue
        }
        const stmt = topLevel(decl)
        if (
          !stmt ||
          stmt === callStatement ||
          (fn && within(decl, fn)) ||
          !MOVABLE.has(stmt.getKind())
        ) {
          blocked ??= { name: symbol.getName(), node }
          continue
        }
        if (!statements.has(stmt)) {
          statements.add(stmt)
          visit(stmt, stmt)
        }
      }
    }
    check(root)
    root.forEachDescendant(check)
  }
  for (const p of moved) visit(p, p)
  if (blocked) {
    ctx.warn(
      `\`${blocked.name}\` is local to the code around defineCms, so the definition can't import it; split the config by hand`,
      blocked.node,
    )
    return
  }

  const movedRanges: Array<Node> = [...moved, ...statements]
  const outside = (node: Node) => !movedRanges.some((r) => within(node, r))
  const usedOutside = (symbol: MorphSymbol | undefined) =>
    symbol !== undefined &&
    file
      .getDescendants()
      .some(
        (node) =>
          (Node.isIdentifier(node) ||
            Node.isShorthandPropertyAssignment(node)) &&
          !Node.isImportSpecifier(node.getParent()) &&
          referenced(node) === symbol &&
          outside(node),
      )

  const ordered = file.getStatements().filter((s) => statements.has(s))
  const shared: Array<string> = []
  const reexported: Array<string> = []
  const stmtTexts = ordered.map((stmt) => {
    const names = declaredNames(stmt)
    const exported = Node.isExportable(stmt) && stmt.isExported()
    const needed = names.filter((n) => usedOutside(n.getSymbol()))
    shared.push(...needed.map((n) => n.getText()))
    if (exported) reexported.push(...names.map((n) => n.getText()))
    const full = file.getFullText()
    const lead = full
      .slice(stmt.getPos(), stmt.getStart())
      .replace(/^\s*\n/, '')
    const body = full.slice(stmt.getStart(), stmt.getEnd())
    return lead + (needed.length && !exported ? `export ${body}` : body)
  })

  const style = styleOf(file)
  const ext = match[1]!
  const definitionPath = join(
    dirname(file.getFilePath()),
    `cms.definition.${ext}`,
  )
  const importPath = `./${basename(definitionPath).replace(/\.[cm]?[jt]sx?$/, '')}`

  const definitionImports: Array<string> = []
  const entryValues = new Set<string>(['defineCmsDefinition'])
  const entryTypes = new Set<string>()
  for (const use of [...imports.values()].sort(
    (a, b) => a.decl.getStart() - b.decl.getStart(),
  )) {
    if (use.decl.getModuleSpecifierValue() !== CORE) {
      const text = printImport(use.decl, (l) => use.names.has(l), style)
      if (text) definitionImports.push(text)
      continue
    }
    const rootOnly = new Set<string>()
    for (const spec of use.decl.getNamedImports()) {
      const local = spec.getAliasNode()?.getText() ?? spec.getName()
      if (!use.names.has(local)) continue
      const name = spec.getName()
      const isType =
        use.decl.isTypeOnly() || spec.isTypeOnly() || DEFINITION_TYPES.has(name)
      if (
        local === name &&
        (DEFINITION_VALUES.has(name) || DEFINITION_TYPES.has(name))
      ) {
        ;(isType ? entryTypes : entryValues).add(local)
        continue
      }
      rootOnly.add(local)
      if (!isType) {
        ctx.warn(
          `\`${spec.getName()}\` comes from the @tanstack/cms-core root, which cms.definition.${ext} shouldn't load; move what uses it to the runtime config`,
          spec,
        )
      }
    }
    const text = printImport(use.decl, (l) => rootOnly.has(l), style)
    if (text) definitionImports.push(text)
  }
  const q = style.quote
  const entryImports = [
    `import { ${[...entryValues].sort().join(', ')} } from ${q}${DEFINITION_ENTRY}${q}${style.semi}`,
    ...(entryTypes.size
      ? [
          `import type { ${[...entryTypes].sort().join(', ')} } from ${q}${DEFINITION_ENTRY}${q}${style.semi}`,
        ]
      : []),
  ]
  if (moved.some((p) => propName(p) === 'plugins')) {
    ctx.warn(
      "`plugins` moved to the definition: list each plugin's definition there and pass plugins with ops or event handlers to the runtime config's `plugins`",
      moved.find((p) => propName(p) === 'plugins'),
    )
  }

  const definitionText = [
    [...entryImports, ...definitionImports].join('\n'),
    ...stmtTexts,
    `export const definition = defineCmsDefinition({\n${block(moved, '  ')}\n})${style.semi}`,
  ].join('\n\n')
  if (!ctx.createFile(definitionPath, `${definitionText}\n`)) return

  // The config: drop what moved, import the definition, pass it first.
  const edits: Array<TextEdit> = []
  const full = file.getFullText()
  for (const p of moved) {
    const comma = /^\s*,/.exec(full.slice(p.getEnd()))
    edits.push({
      start: p.getPos(),
      end: p.getEnd() + (comma ? comma[0].length : 0),
      text: '',
    })
  }
  edits.push({
    start: obj.getStart(),
    end: obj.getStart(),
    text: 'definition, ',
  })
  for (const stmt of ordered) {
    edits.push({ start: stmt.getPos(), end: stmt.getEnd(), text: '' })
  }
  for (const use of imports.values()) {
    const locals = importLocalNames(use.decl)
    const keep = new Set(
      locals.filter((l) => {
        if (!use.names.has(l)) return true
        const spec = use.decl
          .getNamedImports()
          .find((s) => (s.getAliasNode()?.getText() ?? s.getName()) === l)
        const id =
          spec?.getAliasNode() ??
          spec?.getNameNode() ??
          (use.decl.getDefaultImport()?.getText() === l
            ? use.decl.getDefaultImport()
            : use.decl.getNamespaceImport())
        return usedOutside(id?.getSymbol())
      }),
    )
    if (keep.size === locals.length) continue
    const text = printImport(use.decl, (l) => keep.has(l), style)
    edits.push(
      text
        ? { start: use.decl.getStart(), end: use.decl.getEnd(), text }
        : { start: use.decl.getPos(), end: use.decl.getEnd(), text: '' },
    )
  }
  const fromDefinition = [
    `import { ${['definition', ...shared].join(', ')} } from ${q}${importPath}${q}${style.semi}`,
    ...(reexported.length
      ? [
          `export { ${reexported.join(', ')} } from ${q}${importPath}${q}${style.semi}`,
        ]
      : []),
  ].join('\n')
  const lastImport = file.getImportDeclarations().at(-1)
  if (lastImport) {
    edits.push({
      start: lastImport.getEnd(),
      end: lastImport.getEnd(),
      text: `\n${fromDefinition}`,
    })
  } else {
    edits.push({ start: 0, end: 0, text: `${fromDefinition}\n\n` })
  }

  const cmsVar = call.getParentIfKind(SyntaxKind.VariableDeclaration)
  if (cmsVar) {
    for (const mod of file.getDescendantsOfKind(SyntaxKind.ModuleDeclaration)) {
      if (mod.getName().replace(/['"]/g, '') !== CORE) continue
      const register = mod.getInterface('Register')
      const type = register?.getProperty('cms')?.getTypeNode()
      if (
        type &&
        Node.isTypeQuery(type) &&
        type.getExprName().getText() === cmsVar.getName()
      ) {
        edits.push({
          start: type.getStart(),
          end: type.getEnd(),
          text: 'typeof definition',
        })
      }
    }
  }
  applyEdits(file, edits)
}

export const definitionSplit: Codemod = {
  name: 'definition-split',
  description:
    'Move collections, admin, and plugins into cms.definition.ts (defineCmsDefinition) and split definePlugin into { definition, runtime }',
  mightApply: (text) =>
    text.includes('defineCms(') || text.includes('definePlugin('),
  transform(file, ctx) {
    splitPlugins(file, ctx)
    splitConfig(file, ctx)
  },
}
