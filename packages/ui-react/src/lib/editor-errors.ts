/**
 * Turn a failed server call into what the editor shows: the message, the
 * `CmsError` code, and validation issues keyed by top-level field name.
 */

export interface EditorError {
  message: string
  code?: string
  /** Top-level field name to message (nested paths are folded into the message). */
  fieldErrors: Record<string, string>
}

interface Issue {
  path: Array<string>
  message: string
}

function isIssueList(value: unknown): value is Array<Issue> {
  return (
    Array.isArray(value) &&
    value.every(
      (i) =>
        typeof i === 'object' &&
        i !== null &&
        Array.isArray((i as Issue).path) &&
        typeof (i as Issue).message === 'string',
    )
  )
}

/** Parse `Invalid <collection> document: a.b: msg; c: msg` when details were lost in transit. */
function issuesFromMessage(message: string): Array<Issue> {
  const match = /^Invalid \S+ document: (.+)$/s.exec(message)
  if (!match?.[1]) return []
  return match[1].split('; ').flatMap((part) => {
    const sep = part.indexOf(': ')
    if (sep <= 0) return []
    return [
      { path: part.slice(0, sep).split('.'), message: part.slice(sep + 2) },
    ]
  })
}

/** Issues keyed by top-level field name, nested paths folded into the message. */
export function fieldErrorsFromIssues(
  issues: ReadonlyArray<Issue>,
): Record<string, string> {
  const fieldErrors: Record<string, string> = {}
  for (const issue of issues) {
    const [name, ...rest] = issue.path
    if (!name) continue
    const text = rest.length
      ? `${rest.join('.')}: ${issue.message}`
      : issue.message
    fieldErrors[name] = fieldErrors[name]
      ? `${fieldErrors[name]}; ${text}`
      : text
  }
  return fieldErrors
}

export function editorError(e: unknown, fallback: string): EditorError {
  const message = e instanceof Error && e.message ? e.message : fallback
  const raw = e as { code?: unknown; details?: unknown } | null
  const code =
    typeof raw?.code === 'string'
      ? raw.code
      : /changed by someone else/.test(message)
        ? 'CONFLICT'
        : undefined
  const issues = isIssueList(raw?.details)
    ? raw.details
    : issuesFromMessage(message)
  return { message, code, fieldErrors: fieldErrorsFromIssues(issues) }
}
