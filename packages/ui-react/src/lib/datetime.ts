/**
 * Conversions between stored ISO datetimes and `<input type="datetime-local">`
 * values, which carry no zone and are read in the browser's local time.
 */

/** An ISO datetime as a local `YYYY-MM-DDTHH:mm` input value. */
export function toDatetimeLocalValue(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A local `datetime-local` input value as an ISO datetime (`''` when empty). */
export function fromDatetimeLocalValue(local: string): string {
  if (!local) return ''
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? local : d.toISOString()
}
