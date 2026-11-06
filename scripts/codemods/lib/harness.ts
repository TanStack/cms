import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'
import { Project, ts } from 'ts-morph'
import type { Node, SourceFile } from 'ts-morph'
import { SURFACES, listWorkspaceFiles } from '../../lib/workspace-files'

export interface CodemodContext {
  /** Flag something the codemod saw but could not rewrite safely. */
  warn: (message: string, node?: Node) => void
  /**
   * Create a new file at `path` (absolute, usually beside the file being
   * transformed). Returns false, with a warning, when it already exists.
   */
  createFile: (path: string, text: string) => boolean
}

export interface Codemod {
  /** The name passed to `pnpm codemod <name>`. */
  name: string
  description: string
  /**
   * Cheap text pre-filter, so files that can't match are never parsed. Also
   * gates which Markdown code blocks are parsed.
   */
  mightApply?: (text: string) => boolean
  /**
   * Rewrite `file` in place (ts-morph manipulation or `applyEdits`). Other
   * files the transform edits through symbol resolution are written too.
   */
  transform: (file: SourceFile, ctx: CodemodContext) => void
}

export interface TextEdit {
  start: number
  end: number
  text: string
}

/**
 * Apply non-overlapping text edits to `file` in one pass. Positions are
 * offsets into the file's current full text, so collect every edit before
 * applying (ts-morph forgets nodes once their file is rewritten).
 */
export function applyEdits(file: SourceFile, edits: ReadonlyArray<TextEdit>) {
  if (!edits.length) return
  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let text = file.getFullText()
  let lastStart = Infinity
  for (const edit of sorted) {
    if (edit.end > lastStart) {
      throw new Error(
        `Overlapping codemod edits at ${edit.start}-${edit.end} in ${file.getFilePath()}`,
      )
    }
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
    lastStart = edit.start
  }
  file.replaceWithText(text)
}

const CODE_EXT = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
])
const MARKDOWN_EXT = new Set(['.md', '.mdx'])

function createProject(inMemory: boolean): Project {
  return new Project({
    useInMemoryFileSystem: inMemory,
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
    compilerOptions: {
      allowJs: true,
      jsx: ts.JsxEmit.Preserve,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
    },
  })
}

function contextFor(
  file: SourceFile,
  label: string,
  warnings: Array<string>,
  created: Map<string, string>,
  options: { cwd?: string; lineOffset?: number } = {},
): CodemodContext {
  return {
    createFile: (path, text) => {
      const project = file.getProject()
      if (
        created.has(path) ||
        project.getSourceFile(path) ||
        (options.cwd !== undefined && existsSync(path))
      ) {
        const where = options.cwd ? relative(options.cwd, path) : path
        warnings.push(`${label}: ${where} already exists; not overwritten`)
        return false
      }
      project.createSourceFile(path, text)
      created.set(path, text)
      return true
    },
    warn: (message, node) => {
      if (!node) {
        warnings.push(`${label}: ${message}`)
        return
      }
      const at = node.getSourceFile()
      const where =
        at === file || !options.cwd
          ? label
          : relative(options.cwd, at.getFilePath())
      const { line, column } = at.getLineAndColumnAtPos(node.getStart())
      const offset = at === file ? (options.lineOffset ?? 0) : 0
      warnings.push(`${where}:${line + offset}:${column}: ${message}`)
    },
  }
}

export interface TransformResult {
  text: string
  warnings: Array<string>
  /** Files the transform created, by path relative to the input's directory. */
  created: Record<string, string>
}

/** Run a codemod over one in-memory source text (tests, Markdown code blocks). */
export function transformSource(
  codemod: Codemod,
  text: string,
  fileName = 'input.tsx',
  lineOffset = 0,
): TransformResult {
  const warnings: Array<string> = []
  const created = new Map<string, string>()
  if (codemod.mightApply && !codemod.mightApply(text)) {
    return { text, warnings, created: {} }
  }
  const project = createProject(true)
  const file = project.createSourceFile(fileName, text, { overwrite: true })
  codemod.transform(
    file,
    contextFor(file, fileName, warnings, created, { lineOffset }),
  )
  const dir = dirname(file.getFilePath())
  return {
    text: file.getFullText(),
    warnings,
    created: Object.fromEntries(
      [...created].map(([path, body]) => [relative(dir, path), body]),
    ),
  }
}

const FENCE =
  /^([ \t]*)(`{3,}|~{3,})[ \t]*(ts|tsx|typescript|js|jsx|javascript|mjs|mts)\b[^\n]*\n([\s\S]*?)\n\1\2[ \t]*$/gm

const FENCE_FILE_EXT: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  mts: 'ts',
  tsx: 'tsx',
  js: 'jsx',
  javascript: 'jsx',
  jsx: 'jsx',
  mjs: 'js',
}

/**
 * Run a codemod over the TypeScript/JavaScript code blocks of a Markdown
 * document. Indented fences (inside list items) are dedented before parsing
 * and re-indented after.
 */
export function transformMarkdown(
  codemod: Codemod,
  text: string,
  fileName = 'input.md',
): { text: string; warnings: Array<string> } {
  const warnings: Array<string> = []
  const out = text.replace(
    FENCE,
    (
      whole,
      indent: string,
      fence: string,
      lang: string,
      body: string,
      offset: number,
    ) => {
      const lines = body.split('\n')
      if (indent && lines.some((l) => l.trim() && !l.startsWith(indent))) {
        return whole
      }
      const code = lines.map((l) => l.slice(indent.length)).join('\n')
      const startLine = text.slice(0, offset).split('\n').length
      const result = transformSource(
        codemod,
        code,
        `${fileName}.${FENCE_FILE_EXT[lang] ?? 'tsx'}`,
        startLine,
      )
      warnings.push(
        ...result.warnings.map((w) =>
          w.replace(`${fileName}.${FENCE_FILE_EXT[lang] ?? 'tsx'}`, fileName),
        ),
      )
      if (result.text === code) return whole
      const reindented = result.text
        .split('\n')
        .map((l) => (l ? indent + l : l))
        .join('\n')
      const header = whole.slice(0, whole.indexOf('\n') + 1)
      return `${header}${reindented}\n${indent}${fence}`
    },
  )
  return { text: out, warnings }
}

export interface RunOptions {
  /** Repo root; `paths` are resolved against it. */
  cwd: string
  /** Files or directories to rewrite. Defaults to every migration surface. */
  paths?: ReadonlyArray<string>
  /** Report what would change without writing. */
  dry?: boolean
}

export interface RunResult {
  /** Repo-relative paths of files that changed (or would, with `dry`). */
  changed: Array<string>
  warnings: Array<string>
}

/**
 * Apply `codemod` across the repo: source files through one ts-morph project
 * (so a transform can follow an import to the file that declares a value),
 * Markdown through its code blocks.
 */
export async function runCodemod(
  codemod: Codemod,
  options: RunOptions,
): Promise<RunResult> {
  const { cwd } = options
  const roots = (options.paths?.length ? options.paths : SURFACES).map((p) =>
    isAbsolute(p) ? relative(cwd, p) : p,
  )
  const files = await listWorkspaceFiles(cwd, roots)
  const warnings: Array<string> = []
  const changed = new Map<string, string>()

  const project = createProject(false)
  const created = new Map<string, string>()
  const original = new Map<string, string>()
  const targets: Array<SourceFile> = []
  for (const rel of files) {
    const abs = resolve(cwd, rel)
    const ext = extname(rel)
    if (!CODE_EXT.has(ext) && !MARKDOWN_EXT.has(ext)) continue
    const text = readFileSync(abs, 'utf8')
    original.set(abs, text)
    if (codemod.mightApply && !codemod.mightApply(text)) continue
    if (MARKDOWN_EXT.has(ext)) {
      const result = transformMarkdown(codemod, text, rel)
      warnings.push(...result.warnings)
      if (result.text !== text) changed.set(rel, result.text)
    } else {
      targets.push(project.addSourceFileAtPath(abs))
    }
  }

  for (const file of targets) {
    const rel = relative(cwd, file.getFilePath())
    codemod.transform(file, contextFor(file, rel, warnings, created, { cwd }))
  }

  // A transform that follows an import edits a file ts-morph loaded on demand,
  // which `getSourceFiles()` does not list; look every scanned file up instead.
  // Edits outside the scanned paths are dropped.
  for (const [abs, before] of original) {
    const file = project.getSourceFile(abs)
    if (file && file.getFullText() !== before) {
      changed.set(relative(cwd, abs), file.getFullText())
    }
  }

  for (const [abs, text] of created) changed.set(relative(cwd, abs), text)

  if (!options.dry) {
    for (const [rel, text] of changed) {
      mkdirSync(dirname(resolve(cwd, rel)), { recursive: true })
      writeFileSync(resolve(cwd, rel), text)
    }
  }
  return { changed: [...changed.keys()].sort(), warnings }
}
