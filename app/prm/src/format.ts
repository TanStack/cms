/** `2026-11-16` → `Nov 16, 2026`. Date-only strings are treated as UTC so SSR and client agree. */
export function formatDate(
  iso: string | undefined,
  options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  },
): string {
  if (!iso) return ''
  const ms = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
  if (Number.isNaN(ms)) return iso
  return new Intl.DateTimeFormat('en-US', {
    ...options,
    timeZone: 'UTC',
  }).format(ms)
}

/** Whole days from today (UTC) until a `YYYY-MM-DD` date; negative once it has passed. */
export function daysUntil(iso: string | undefined, nowMs = Date.now()) {
  if (!iso) return null
  const target = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(target)) return null
  const today = Date.parse(
    `${new Date(nowMs).toISOString().slice(0, 10)}T00:00:00Z`,
  )
  return Math.round((target - today) / 86_400_000)
}

/** `https://www.linkedin.com/in/x/` → `linkedin.com/in/x` */
export function displayUrl(url: string): string {
  return url
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/$/, '')
}
