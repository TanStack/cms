/**
 * `createLocalMedia()` — media bytes on the local filesystem, the default backend
 * (`<dataDir>/uploads`). Safe to construct in isomorphic config: `node:fs`
 * loads lazily, server-side only.
 */
import { nodeImport } from '../storage/node-import'
import type * as FsPromises from 'node:fs/promises'
import type * as NodePath from 'node:path'
import { resolveDataDir } from '../storage/node-sqlite'
import type { MediaAdapter, MediaListEntry } from './types'

export interface LocalMediaOptions {
  /** Upload directory. Defaults to `<dataDir>/uploads`. */
  dir?: string | (() => string)
}

/** Object keys are flat or `/`-nested segments of safe characters only. */
export function isSafeMediaKey(key: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(key) &&
    !key.split('/').some((seg) => seg === '..' || seg === '.')
  )
}

export function createLocalMedia(
  options: LocalMediaOptions = {},
): MediaAdapter {
  const dir = () => {
    const d = options.dir ?? `${resolveDataDir()}/uploads`
    return typeof d === 'function' ? d() : d
  }
  const fs = () => nodeImport<typeof FsPromises>('node:fs/promises')
  const pathMod = () => nodeImport<typeof NodePath>('node:path')

  async function resolve(key: string): Promise<string> {
    if (!isSafeMediaKey(key)) throw new Error(`Invalid media key: ${key}`)
    const path = await pathMod()
    return path.join(dir(), ...key.split('/'))
  }

  return {
    version: 1,
    name: 'local',
    async put(key, bytes) {
      const file = await resolve(key)
      const [f, path] = await Promise.all([fs(), pathMod()])
      await f.mkdir(path.dirname(file), { recursive: true })
      await f.writeFile(file, bytes)
    },
    async get(key) {
      if (!isSafeMediaKey(key)) return null
      try {
        const bytes = await (await fs()).readFile(await resolve(key))
        return { bytes: new Uint8Array(bytes) }
      } catch {
        return null
      }
    },
    async delete(key) {
      try {
        await (await fs()).unlink(await resolve(key))
      } catch {
        // already gone
      }
    },
    async *list(): AsyncIterable<MediaListEntry> {
      const [f, path] = await Promise.all([fs(), pathMod()])
      const root = dir()
      let names: Array<string>
      try {
        names = await f.readdir(root)
      } catch {
        return
      }
      for (const name of names) {
        if (!isSafeMediaKey(name)) continue
        try {
          const stat = await f.stat(path.join(root, name))
          if (!stat.isFile()) continue
          yield { key: name, size: stat.size, lastModified: stat.mtime }
        } catch {
          // raced with a delete
        }
      }
    },
  }
}

/** @deprecated Use `createLocalMedia`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const localMedia = createLocalMedia
