import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('../src', import.meta.url))

/** Admin surfaces whose user-visible text must come from `adminT`. */
const ADMIN_FILES = [
  'components/admin-shell.tsx',
  'components/agent-chat.tsx',
  'components/content-list.tsx',
  'components/markdown-editor.tsx',
  ...readdirSync(path.join(SRC, 'components/editor')).map(
    (f) => `components/editor/${f}`,
  ),
  'routes/agent.tsx',
  'routes/content.tsx',
  'routes/edit.$collection.$id.tsx',
  'routes/review.tsx',
  'routes/settings.tsx',
]

const TEXT_ATTRS = new Set([
  'placeholder',
  'title',
  'aria-label',
  'alt',
  'label',
])
const hasWords = (s: string) =>
  /[A-Za-z]{2,}/.test(s) && !/^#[0-9a-f]{3,8}$/i.test(s.trim())

/** Identifiers inside `<code>` are not translated. */
function inCode(node: ts.JsxText): boolean {
  const parent = node.parent
  return (
    ts.isJsxElement(parent) &&
    /^code$/i.test(parent.openingElement.tagName.getText())
  )
}

/** A literal that ends up as a JSX child, possibly via `?:`, `??`, `||`, or `&&`. */
function rendersAsText(node: ts.Node): boolean {
  let child = node
  let parent = node.parent
  while (
    ts.isParenthesizedExpression(parent) ||
    (ts.isConditionalExpression(parent) && parent.condition !== child) ||
    (ts.isBinaryExpression(parent) &&
      [
        ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
      ].includes(parent.operatorToken.kind) &&
      parent.right === child)
  ) {
    child = parent
    parent = parent.parent
  }
  if (!ts.isJsxExpression(parent)) return false
  return (
    !ts.isJsxAttribute(parent.parent) ||
    TEXT_ATTRS.has(parent.parent.name.getText())
  )
}

export function hardcodedStrings(file: string): Array<string> {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(SRC, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const found: Array<string> = []
  const report = (node: ts.Node, text: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    found.push(`${file}:${line + 1} ${text.trim().replace(/\s+/g, ' ')}`)
  }
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && hasWords(node.text) && !inCode(node)) {
      report(node, node.text)
    }
    if (
      ts.isJsxAttribute(node) &&
      TEXT_ATTRS.has(node.name.getText(source)) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      hasWords(node.initializer.text)
    ) {
      report(node, node.initializer.text)
    }
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      hasWords(node.text) &&
      rendersAsText(node)
    ) {
      report(node, node.text)
    }
    if (ts.isTemplateExpression(node) && rendersAsText(node)) {
      const text = [
        node.head.text,
        ...node.templateSpans.map((s) => s.literal.text),
      ].join(' ')
      if (hasWords(text)) report(node, text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('admin strings', () => {
  it('routes every user-visible admin string through adminT', () => {
    expect(ADMIN_FILES.flatMap(hardcodedStrings)).toEqual([])
  })
})
