/**
 * A small, dependency-free 5-field cron parser (minute hour day-of-month
 * month day-of-week), evaluated in UTC. Supports `*`, lists (`1,15`), ranges
 * (`9-17`), steps (star-slash-5, `0-30/10`), and three-letter month/weekday
 * names (`JAN`, `MON`). Day-of-week accepts both `0` and `7` for Sunday.
 *
 * When both day-of-month and day-of-week are restricted, a time matches if
 * *either* field matches (the traditional Vixie-cron rule).
 *
 * Client-safe; shared by schedule validation and the server dispatcher.
 */

const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
}
const DAYS: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
}

interface CronField {
  /** The set of matching values; `null` means `*` (matches anything). */
  values: Set<number> | null
}

export interface CronExpr {
  minute: CronField
  hour: CronField
  dom: CronField
  month: CronField
  dow: CronField
  /** Both day fields are restricted → OR them (Vixie semantics). */
  bothDays: boolean
}

function parseField(
  raw: string,
  min: number,
  max: number,
  names?: Record<string, number>,
): CronField {
  if (raw === '*') return { values: null }
  const values = new Set<number>()
  for (const part of raw.split(',')) {
    const segments = part.split('/')
    if (!part || segments.length > 2 || segments[1] === '')
      throw new Error(`Invalid cron segment: "${part}"`)
    const [rangePart, stepPart] = segments
    const step = stepPart !== undefined ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(`Invalid cron step in "${part}"`)
    }
    let lo: number
    let hi: number
    if (rangePart === '*' || rangePart === undefined) {
      lo = min
      hi = max
    } else {
      const bounds = rangePart.split('-')
      if (bounds.length > 2 || bounds.some((b) => !b))
        throw new Error(`Invalid cron range: "${part}"`)
      const resolve = (token: string): number => {
        const named = names?.[token.toUpperCase()]
        if (named === undefined && !/^\d+$/.test(token))
          throw new Error(`Invalid cron value "${token}"`)
        const n = named ?? Number(token)
        if (!Number.isInteger(n))
          throw new Error(`Invalid cron value "${token}"`)
        return n
      }
      lo = resolve(bounds[0] as string)
      hi = bounds[1] !== undefined ? resolve(bounds[1]) : lo
    }
    if (lo < min || hi > max || lo > hi)
      throw new Error(`Cron range must be between ${min} and ${max}: "${part}"`)
    for (let v = lo; v <= hi; v += step) {
      // Normalize Sunday-as-7 to 0 for day-of-week.
      values.add(max === 7 && v === 7 ? 0 : v)
    }
  }
  return { values }
}

/** Parse a 5-field cron expression. Throws on malformed input. */
export function parseCron(expr: string): CronExpr {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) {
    throw new Error(
      `Cron expression must have 5 fields (got ${fields.length}): "${expr}"`,
    )
  }
  const [minute, hour, dom, month, dow] = fields as [
    string,
    string,
    string,
    string,
    string,
  ]
  return {
    minute: parseField(minute, 0, 59),
    hour: parseField(hour, 0, 23),
    dom: parseField(dom, 1, 31),
    month: parseField(month, 1, 12, MONTHS),
    // Day-of-week max 7 so `7` is accepted and folded to `0`.
    dow: parseField(dow, 0, 7, DAYS),
    bothDays: dom !== '*' && dow !== '*',
  }
}

function fieldMatches(field: CronField, value: number): boolean {
  return field.values === null || field.values.has(value)
}

/** Whether `date` (UTC) matches the parsed expression, to minute resolution. */
export function cronMatches(cron: CronExpr, date: Date): boolean {
  if (!fieldMatches(cron.minute, date.getUTCMinutes())) return false
  if (!fieldMatches(cron.hour, date.getUTCHours())) return false
  if (!fieldMatches(cron.month, date.getUTCMonth() + 1)) return false
  const domMatch = fieldMatches(cron.dom, date.getUTCDate())
  const dowMatch = fieldMatches(cron.dow, date.getUTCDay())
  // When both day fields are restricted, match if either does.
  if (cron.bothDays) return domMatch || dowMatch
  return domMatch && dowMatch
}

/**
 * The first minute strictly after `after` that matches `expr`. Scans minute by
 * minute for up to ~4 years; throws if nothing matches (an impossible
 * expression such as `0 0 30 2 *`).
 */
export function nextCronRun(expr: string, after: Date): Date {
  const cron = parseCron(expr)
  // Start at the next whole minute after `after`.
  const d = new Date(after.getTime())
  d.setUTCSeconds(0, 0)
  d.setUTCMinutes(d.getUTCMinutes() + 1)
  const limit = 366 * 4 * 24 * 60
  for (let i = 0; i < limit; i++) {
    if (cronMatches(cron, d)) return d
    d.setUTCMinutes(d.getUTCMinutes() + 1)
  }
  throw new Error(`Cron expression never matches within 4 years: "${expr}"`)
}
