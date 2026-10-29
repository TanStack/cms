/**
 * Code-enforced allowlist & PII scrubber for enrichment (§2.4 & §5.5).
 *
 * Rules enforced in code (not only in the LLM prompt):
 * 1. Never fetch or return search results from X / Twitter (`x.com`, `twitter.com`, `t.co`).
 * 2. Never fetch or return search results from people-search brokers or
 *    contact-info harvesters (RocketReach, ZoomInfo, Apollo, Lusha, Spokeo,
 *    BeenVerified, Whitepages, Clearbit, Hunter, SignalHire, PeopleDataLabs,
 *    ContactOut, Radaris, TruePeopleSearch, FastPeopleSearch,Pipl, etc.).
 * 3. Strip personal email addresses and phone numbers from extracted page text
 *    before handing it to the model.
 */

export const FORBIDDEN_HOSTS = [
  // X / Twitter — never used as a sourcing channel (§2.4)
  'x.com',
  'twitter.com',
  'mobile.twitter.com',
  't.co',
  'nitter.net',
  // People-search brokers & contact harvesters
  'rocketreach.co',
  'zoominfo.com',
  'apollo.io',
  'lusha.com',
  'spokeo.com',
  'beenverified.com',
  'whitepages.com',
  'truepeoplesearch.com',
  'fastpeoplesearch.com',
  'radaris.com',
  'pipl.com',
  'peopledatalabs.com',
  'signalhire.com',
  'contactout.com',
  'hunter.io',
  'clearbit.com',
  'seamless.ai',
  'swordfish.ai',
  'nymeria.io',
  'kaspr.io',
  'intelius.com',
  'mylife.com',
  'instantcheckmate.com',
  'truthfinder.com',
] as const

export function isAllowedSourceUrl(rawUrl: string): {
  allowed: boolean
  reason?: string
} {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { allowed: false, reason: `Invalid URL: ${rawUrl}` }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      allowed: false,
      reason: `Unsupported URL protocol: ${parsed.protocol}`,
    }
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  for (const forbidden of FORBIDDEN_HOSTS) {
    if (host === forbidden || host.endsWith(`.${forbidden}`)) {
      return {
        allowed: false,
        reason: `Blocked by CRM source policy (§2.4): "${host}" is a forbidden source (${forbidden}).`,
      }
    }
  }
  return { allowed: true }
}

export function assertAllowedSourceUrl(rawUrl: string): void {
  const check = isAllowedSourceUrl(rawUrl)
  if (!check.allowed) {
    throw new Error(check.reason ?? `Forbidden source URL: ${rawUrl}`)
  }
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
const PHONE_RE =
  /(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g

/**
 * Redact email addresses and phone numbers from extracted web text so the
 * enrichment agent never ingests or echoes personal contact details (§2.4).
 */
export function scrubPersonalContactInfo(text: string): string {
  return text
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(PHONE_RE, '[redacted-phone]')
}
