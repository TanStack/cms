/**
 * `createS3Media()` — TanStack CMS media on any S3-compatible object store
 * (AWS S3, Cloudflare R2, MinIO, Backblaze B2, Tigris), signed with SigV4
 * via `aws4fetch` (no AWS SDK, runs on Node, Workers, Bun, Deno).
 *
 * ```ts
 * import { createS3Media } from '@tanstack/cms-media-s3'
 * defineCms({
 *   collections,
 *   blockTypes,
 *   media: createS3Media({
 *     bucket: 'cms-media',
 *     endpoint: 'https://<account>.r2.cloudflarestorage.com',
 *     // optional: serve straight from a public bucket / CDN
 *     publicUrl: 'https://media.example.com',
 *   }),
 * })
 * ```
 *
 * Credentials default to `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (or the
 * `AWS_*` equivalents), read lazily on the server — safe in isomorphic config.
 */
import { AwsClient } from 'aws4fetch'
import { isSafeMediaKey } from '@tanstack/cms-core/media'
import type { MediaAdapter, MediaListEntry } from '@tanstack/cms-core/media'

type Lazy<T> = T | (() => T)

export interface S3MediaOptions {
  bucket: Lazy<string>
  /** Region; `auto` for R2. Defaults to `S3_REGION`, `AWS_REGION`, or `auto`. */
  region?: Lazy<string>
  /**
   * Custom endpoint (R2, MinIO, B2…), e.g. `https://<id>.r2.cloudflarestorage.com`.
   * Omit for AWS S3 (virtual-hosted URLs).
   */
  endpoint?: Lazy<string | undefined>
  accessKeyId?: Lazy<string | undefined>
  secretAccessKey?: Lazy<string | undefined>
  sessionToken?: Lazy<string | undefined>
  /** Key prefix inside the bucket, e.g. `cms/`. */
  prefix?: string
  /**
   * Public base URL (CDN / public bucket). When set, `/api/media/<id>`
   * redirects there instead of proxying bytes. A function gets the full key.
   */
  publicUrl?: string | ((key: string) => string)
  /** Path-style URLs (`endpoint/bucket/key`). Default: true with `endpoint`. */
  forcePathStyle?: boolean
  /** Custom fetch (tests, proxies). */
  fetch?: typeof fetch
}

function read<T>(v: Lazy<T>): T {
  return typeof v === 'function' ? (v as () => T)() : v
}

function env(...names: Array<string>): string | undefined {
  if (typeof process === 'undefined') return undefined
  for (const n of names) {
    const v = process.env[n]
    if (v) return v
  }
  return undefined
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

function xmlValues(xml: string, tag: string): Array<string> {
  const out: Array<string> = []
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) out.push(m[1] ?? '')
  return out
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export class S3MediaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'S3MediaError'
  }
}

function publicUrlFor(
  publicUrl: S3MediaOptions['publicUrl'],
  prefix: string,
): ((key: string) => string) | undefined {
  if (!publicUrl) return undefined
  if (typeof publicUrl === 'function') return (key) => publicUrl(prefix + key)
  const base = publicUrl.replace(/\/+$/, '')
  return (key) => `${base}/${encodeKey(prefix + key)}`
}

export function createS3Media(options: S3MediaOptions): MediaAdapter {
  const prefix = (options.prefix ?? '').replace(/^\/+/, '')
  let client: AwsClient | null = null

  function aws(): AwsClient {
    if (client) return client
    const accessKeyId =
      read(options.accessKeyId) ?? env('S3_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID')
    const secretAccessKey =
      read(options.secretAccessKey) ??
      env('S3_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY')
    if (!accessKeyId || !secretAccessKey) {
      throw new Error(
        'createS3Media: missing credentials (accessKeyId / secretAccessKey or S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY).',
      )
    }
    client = new AwsClient({
      accessKeyId,
      secretAccessKey,
      sessionToken:
        read(options.sessionToken) ??
        env('S3_SESSION_TOKEN', 'AWS_SESSION_TOKEN'),
      service: 's3',
      region: read(options.region) ?? env('S3_REGION', 'AWS_REGION') ?? 'auto',
    })
    return client
  }

  function bucketUrl(): string {
    const bucket = read(options.bucket)
    const endpoint = read(options.endpoint)?.replace(/\/+$/, '')
    if (endpoint) {
      const pathStyle = options.forcePathStyle ?? true
      if (pathStyle) return `${endpoint}/${bucket}`
      const u = new URL(endpoint)
      return `${u.protocol}//${bucket}.${u.host}`
    }
    const region =
      read(options.region) ?? env('S3_REGION', 'AWS_REGION') ?? 'us-east-1'
    return `https://${bucket}.s3.${region}.amazonaws.com`
  }

  function objectUrl(key: string): string {
    if (!isSafeMediaKey(key)) throw new Error(`Invalid media key: ${key}`)
    return `${bucketUrl()}/${encodeKey(prefix + key)}`
  }

  async function send(url: string, init: RequestInit): Promise<Response> {
    const signed = await aws().sign(url, init)
    return (options.fetch ?? fetch)(signed)
  }

  async function fail(res: Response, what: string): Promise<never> {
    const body = await res.text().catch(() => '')
    const code = xmlValues(body, 'Code')[0]
    throw new S3MediaError(
      `createS3Media ${what} failed: ${res.status}${code ? ` ${code}` : ''}`,
      res.status,
    )
  }

  return {
    name: 's3',
    version: 1,
    async put(key, bytes, { contentType }) {
      const res = await send(objectUrl(key), {
        method: 'PUT',
        body: bytes as BodyInit,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
      if (!res.ok) await fail(res, `PUT ${key}`)
    },
    async get(key) {
      if (!isSafeMediaKey(key)) return null
      const res = await send(objectUrl(key), { method: 'GET' })
      if (res.status === 404) return null
      if (!res.ok) await fail(res, `GET ${key}`)
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        contentType: res.headers.get('content-type') ?? undefined,
      }
    },
    async delete(key) {
      const res = await send(objectUrl(key), { method: 'DELETE' })
      if (!res.ok && res.status !== 404) await fail(res, `DELETE ${key}`)
    },
    async *list(): AsyncIterable<MediaListEntry> {
      let token: string | undefined
      do {
        const u = new URL(bucketUrl())
        u.searchParams.set('list-type', '2')
        if (prefix) u.searchParams.set('prefix', prefix)
        if (token) u.searchParams.set('continuation-token', token)
        const res = await send(u.toString(), { method: 'GET' })
        if (!res.ok) await fail(res, 'LIST')
        const xml = await res.text()
        for (const c of xmlValues(xml, 'Contents')) {
          const key = decodeXml(xmlValues(c, 'Key')[0] ?? '').slice(
            prefix.length,
          )
          if (!key) continue
          const modified = xmlValues(c, 'LastModified')[0]
          yield {
            key,
            size: Number(xmlValues(c, 'Size')[0] ?? 0),
            ...(modified ? { lastModified: new Date(modified) } : {}),
          }
        }
        token =
          xmlValues(xml, 'IsTruncated')[0] === 'true'
            ? decodeXml(xmlValues(xml, 'NextContinuationToken')[0] ?? '')
            : undefined
      } while (token)
    },
    publicUrl: publicUrlFor(options.publicUrl, prefix),
  }
}

/** @deprecated Use `createS3Media`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const s3Media = createS3Media
