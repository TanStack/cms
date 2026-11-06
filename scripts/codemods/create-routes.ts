/**
 * `cmsVirtualRoutes(options)` → `createRoutes(definition, spec)`.
 *
 * - `include: { public: false }` → `public: false` (a surface left out is
 *   still mounted, so `true` entries are dropped).
 * - `routes: { agent: './agent.tsx', notFound: false }` → the key under its
 *   surface: `admin: { agent: './agent.tsx' }`, `public: { notFound: false }`.
 * - `children` → `custom`; `rootFile` stays.
 * - `adminBasePath` and `plugins` are dropped, with a warning: `createRoutes`
 *   reads both from the definition, so check `cms.definition.ts` sets them.
 * - `routesDirectory` / `generatedDirectory` move to the file's
 *   `tanstackCms()` call, or are reported when there is none.
 *
 * The import from `@tanstack/cms-ui-react/virtual-routes` is renamed, and a
 * file that imports it gets `import { definition } from './src/cms.definition'`
 * (the `vite.config.ts` location) unless a `definition` is already in scope.
 * `CmsVirtualRoutesOptions` becomes `CreateRoutesSpec`. Options it can't read
 * statically (spreads, a non-literal `include` or `routes`) are reported, and
 * then nothing in that file is rewritten.
 */
import { Node, SyntaxKind } from 'ts-morph'
import type {
  CallExpression,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph'
import { CMS_ROUTE_KEYS } from '../../packages/core/src/lib/definition'
import { applyEdits } from './lib/harness'
import type { Codemod, CodemodContext, TextEdit } from './lib/harness'

const MODULE = '@tanstack/cms-ui-react/virtual-routes'
const OLD_FN = 'cmsVirtualRoutes'
const NEW_FN = 'createRoutes'
const OLD_TYPE = 'CmsVirtualRoutesOptions'
const NEW_TYPE = 'CreateRoutesSpec'
const DEFINITION_PATH = './src/cms.definition'

const SURFACES = ['public', 'admin', 'api'] as const
type Surface = (typeof SURFACES)[number]
const BUILD_OPTIONS = ['routesDirectory', 'generatedDirectory'] as const

function surfaceOf(key: string): Surface | undefined {
  return SURFACES.find((s) =>
    (CMS_ROUTE_KEYS[s] as ReadonlyArray<string>).includes(key),
  )
}

function propName(prop: Node): string | undefined {
  if (
    Node.isPropertyAssignment(prop) ||
    Node.isShorthandPropertyAssignment(prop)
  ) {
    const name = prop.getNameNode()
    return Node.isStringLiteral(name) ? name.getLiteralValue() : name.getText()
  }
  return undefined
}

/** The value text of a `key: value` or shorthand `key` property. */
function valueText(prop: Node): string {
  if (Node.isPropertyAssignment(prop))
    return prop.getInitializerOrThrow().getText()
  return prop.getText()
}

function literalObject(prop: Node): ObjectLiteralExpression | undefined {
  if (!Node.isPropertyAssignment(prop)) return undefined
  const init = prop.getInitializer()
  return init && Node.isObjectLiteralExpression(init) ? init : undefined
}

function lineIndent(node: Node): string {
  const text = node.getSourceFile().getFullText()
  const lineStart = text.lastIndexOf('\n', node.getStart() - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart))![0]
}

interface CallPlan {
  /** Spec entries in output order, as `key: value` texts. */
  entries: Array<string>
  /** `routesDirectory` / `generatedDirectory` entries for `tanstackCms()`. */
  build: Array<string>
  /** Comments inside the old options, kept at the top of the new spec. */
  comments: Array<string>
}

function commentsOf(node: Node): Array<string> {
  return node.getLeadingCommentRanges().map((r) => r.getText())
}

/** The new spec for one call's options object, or undefined when it can't be read. */
function planOptions(
  options: ObjectLiteralExpression,
  ctx: CodemodContext,
): CallPlan | undefined {
  const surfaces = new Map<Surface, string>()
  const overrides = new Map<Surface, Array<string>>()
  let rootFile: string | undefined
  let custom: string | undefined
  const build: Array<string> = []
  const removed: Array<[string, Node]> = []
  const comments: Array<string> = []

  for (const prop of options.getProperties()) {
    comments.push(...commentsOf(prop))
    const name = propName(prop)
    if (name === undefined) {
      ctx.warn(
        `${OLD_FN}(): can't read a spread or computed option; migrate this call by hand`,
        prop,
      )
      return undefined
    }
    switch (name) {
      case 'rootFile':
        rootFile = valueText(prop)
        break
      case 'children':
        custom = valueText(prop)
        break
      case 'include': {
        const obj = literalObject(prop)
        if (!obj) {
          ctx.warn(
            `${OLD_FN}(): \`include\` isn't an object literal; set \`public\` / \`admin\` / \`api\` by hand`,
            prop,
          )
          return undefined
        }
        for (const p of obj.getProperties()) {
          comments.push(...commentsOf(p))
          const surface = propName(p)
          if (
            !surface ||
            !(SURFACES as ReadonlyArray<string>).includes(surface)
          ) {
            ctx.warn(
              `${OLD_FN}(): unknown \`include\` entry; migrate this call by hand`,
              p,
            )
            return undefined
          }
          const v = valueText(p)
          if (v !== 'true') surfaces.set(surface as Surface, v)
        }
        break
      }
      case 'routes': {
        const obj = literalObject(prop)
        if (!obj) {
          ctx.warn(
            `${OLD_FN}(): \`routes\` isn't an object literal; move each override under its surface by hand`,
            prop,
          )
          return undefined
        }
        for (const p of obj.getProperties()) {
          comments.push(...commentsOf(p))
          const key = propName(p)
          const surface = key ? surfaceOf(key) : undefined
          if (!key || !surface) {
            ctx.warn(
              `${OLD_FN}(): unknown route key; migrate this call by hand`,
              p,
            )
            return undefined
          }
          const list = overrides.get(surface) ?? []
          list.push(`${key}: ${valueText(p)}`)
          overrides.set(surface, list)
        }
        break
      }
      case 'adminBasePath':
      case 'plugins':
        removed.push([name, prop])
        break
      case 'routesDirectory':
      case 'generatedDirectory':
        build.push(
          Node.isShorthandPropertyAssignment(prop)
            ? name
            : `${name}: ${valueText(prop)}`,
        )
        break
      default:
        ctx.warn(
          `${OLD_FN}(): unknown option \`${name}\`; migrate this call by hand`,
          prop,
        )
        return undefined
    }
  }

  for (const [surface, list] of overrides) {
    const mounted = surfaces.get(surface)
    if (mounted === 'false') continue
    if (mounted !== undefined) {
      ctx.warn(
        `${OLD_FN}(): \`include.${surface}\` isn't a literal, so its \`routes\` overrides can't be merged; migrate this call by hand`,
        options,
      )
      return undefined
    }
    surfaces.set(surface, `{ ${list.join(', ')} }`)
  }

  for (const [name, prop] of removed) {
    ctx.warn(
      name === 'adminBasePath'
        ? `${NEW_FN}() reads the admin base path from the definition; check cms.definition.ts sets \`admin: { basePath: ${valueText(prop)} }\``
        : `${NEW_FN}() reads plugin routes from the definition; check cms.definition.ts lists these plugins (\`plugins: ${valueText(prop)}\`)`,
      prop,
    )
  }

  const entries: Array<string> = []
  if (rootFile !== undefined) entries.push(`rootFile: ${rootFile}`)
  for (const surface of SURFACES) {
    const v = surfaces.get(surface)
    if (v !== undefined) entries.push(`${surface}: ${v}`)
  }
  if (custom !== undefined) entries.push(`custom: ${custom}`)
  return { entries, build, comments }
}

function printObject(
  plan: CallPlan,
  multiline: boolean,
  indent: string,
): string {
  if (!multiline && !plan.comments.length) {
    return `{ ${plan.entries.join(', ')} }`
  }
  const inner = `${indent}  `
  const lines = [...plan.comments, ...plan.entries.map((e) => `${e},`)]
  return `{\n${lines.map((l) => `${inner}${l}`).join('\n')}\n${indent}}`
}

function moveBuildOptions(
  file: SourceFile,
  build: ReadonlyArray<string>,
  call: CallExpression,
  edits: Array<TextEdit>,
  ctx: CodemodContext,
): void {
  const plugin = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((c) => c.getExpression().getText() === 'tanstackCms')
  const [arg, ...rest] = plugin?.getArguments() ?? []
  if (!plugin || rest.length || (arg && !Node.isObjectLiteralExpression(arg))) {
    ctx.warn(
      `${NEW_FN}() no longer takes ${build.map((b) => `\`${b.split(':')[0]}\``).join(' or ')}; pass ${build.length > 1 ? 'them' : 'it'} to the tanstackCms() Vite plugin`,
      call,
    )
    return
  }
  if (!arg) {
    const open = plugin.getEnd() - 1
    edits.push({ start: open, end: open, text: `{ ${build.join(', ')} }` })
    return
  }
  const props = arg.getProperties()
  const at = props.length ? props.at(-1)!.getEnd() : arg.getStart() + 1
  edits.push({
    start: at,
    end: at,
    text: props.length ? `, ${build.join(', ')}` : ` ${build.join(', ')} `,
  })
}

function transform(file: SourceFile, ctx: CodemodContext): void {
  const edits: Array<TextEdit> = []
  let imported = false
  let fnName = OLD_FN

  for (const decl of file.getImportDeclarations()) {
    if (decl.getModuleSpecifierValue() !== MODULE) continue
    for (const spec of decl.getNamedImports()) {
      const name = spec.getName()
      if (name !== OLD_FN && name !== OLD_TYPE) continue
      const alias = spec.getAliasNode()
      if (name === OLD_FN) {
        imported = true
        if (alias) fnName = alias.getText()
      }
      const nameNode = spec.getNameNode()
      edits.push({
        start: nameNode.getStart(),
        end: nameNode.getEnd(),
        text: name === OLD_FN ? NEW_FN : NEW_TYPE,
      })
    }
  }

  for (const id of file.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== OLD_TYPE) continue
    if (id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)) continue
    edits.push({ start: id.getStart(), end: id.getEnd(), text: NEW_TYPE })
  }

  let rewroteCall = false
  let failed = false
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== fnName) continue
    const args = call.getArguments()
    const callee = call.getExpression()
    const calleeEdit: TextEdit | undefined =
      fnName === OLD_FN
        ? { start: callee.getStart(), end: callee.getEnd(), text: NEW_FN }
        : undefined
    if (args.length === 0) {
      if (calleeEdit) edits.push(calleeEdit)
      const open = call.getEnd() - 1
      edits.push({ start: open, end: open, text: 'definition' })
      rewroteCall = true
      continue
    }
    const [options] = args
    if (args.length > 1 || !Node.isObjectLiteralExpression(options)) {
      ctx.warn(
        `${OLD_FN}(): the options aren't an object literal; rewrite as ${NEW_FN}(definition, spec) by hand`,
        call,
      )
      failed = true
      continue
    }
    const plan = planOptions(options, ctx)
    if (!plan) {
      failed = true
      continue
    }
    if (calleeEdit) edits.push(calleeEdit)
    const text = plan.entries.length
      ? `definition, ${printObject(plan, options.getText().includes('\n'), lineIndent(options))}`
      : 'definition'
    edits.push({ start: options.getStart(), end: options.getEnd(), text })
    if (plan.build.length) moveBuildOptions(file, plan.build, call, edits, ctx)
    rewroteCall = true
  }

  // A half-migrated file wouldn't compile either way; leave it whole for the
  // hand migration the warnings ask for.
  if (failed) return

  if (imported && rewroteCall && !file.getLocal('definition')) {
    const q = file
      .getImportDeclarations()
      .some((d) => d.getModuleSpecifier().getText().startsWith('"'))
      ? '"'
      : "'"
    const last = file.getImportDeclarations().at(-1)!
    const semi = last.getText().trimEnd().endsWith(';') ? ';' : ''
    edits.push({
      start: last.getEnd(),
      end: last.getEnd(),
      text: `\nimport { definition } from ${q}${DEFINITION_PATH}${q}${semi}`,
    })
  }

  applyEdits(file, edits)
}

export const createRoutes: Codemod = {
  name: 'create-routes',
  description:
    'Rewrite cmsVirtualRoutes(options) as createRoutes(definition, spec): include/routes → per-surface spec, children → custom; adminBasePath and plugins come from the definition',
  mightApply: (text) => text.includes(OLD_FN) || text.includes(OLD_TYPE),
  transform,
}
