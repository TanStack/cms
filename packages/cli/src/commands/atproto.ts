import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  backfillRepo,
  createAtpClient,
  publishDocument,
  recordsToDocuments,
  syncSince,
} from '@tanstack/cms-connect-atproto'
import { loadCms } from '../load'
import type {
  AtpClient,
  AtpConnectorConfig,
} from '@tanstack/cms-connect-atproto'
import type { Io } from '../io'

export interface AtpCommandOptions {
  subcommand?: string
  /** Positional args after the subcommand (e.g. collection + id for publish). */
  args?: Array<string>
  handle?: string
  did?: string
  collection?: string
  mode?: 'repo' | 'feed'
  since?: string
  max?: number
  out?: string
  config?: string
  cwd: string
  /** Test seam: inject a client instead of constructing the live SDK one. */
  createClient?: (config?: AtpConnectorConfig) => Promise<AtpClient>
}

const USAGE = `Usage:
  tanstack-cms atproto connect
  tanstack-cms atproto pull (--handle <h> | --did <did>) [--collection <name>] [--mode repo|feed] [--max <n>] [--out <dir>]
  tanstack-cms atproto publish <collection> <id>
  tanstack-cms atproto sync (--handle <h> | --did <did>) [--since <iso>] [--max <n>] [--out <dir>]`

export async function atprotoCommand(
  options: AtpCommandOptions,
  io: Io,
): Promise<number> {
  const sub = options.subcommand ?? 'connect'
  const makeClient = options.createClient ?? createAtpClient

  if (sub === 'connect') {
    try {
      const client = await makeClient()
      if (client.did) {
        io.log(
          `Connected as ${client.handle ? `@${client.handle} ` : ''}(${client.did}).`,
        )
      } else {
        io.log(
          'Connected anonymously (read-only). Set ATP_IDENTIFIER and ATP_APP_PASSWORD to publish.',
        )
      }
      return 0
    } catch (e) {
      io.error(e instanceof Error ? e.message : String(e))
      return 1
    }
  }

  if (sub === 'pull' || sub === 'sync') {
    const actor = options.did ?? options.handle
    if (!actor) {
      io.error(USAGE)
      return 2
    }
    const outDir = path.resolve(options.cwd, options.out ?? '.')
    const collection = options.collection ?? 'atproto_posts'
    try {
      const client = await makeClient()
      const records =
        sub === 'pull'
          ? await backfillRepo(client, {
              actor,
              ...(options.mode ? { mode: options.mode } : {}),
              ...(options.max ? { maxRecords: options.max } : {}),
              onProgress: (count) => io.log(`[ingest] ${count} record(s)`),
            })
          : (
              await syncSince(client, {
                actor,
                ...(options.since ? { sinceIso: options.since } : {}),
                ...(options.max ? { maxRecords: options.max } : {}),
              })
            ).records
      const { documents } = await recordsToDocuments(records, client)

      mkdirSync(outDir, { recursive: true })
      const irPath = path.join(outDir, 'atp-ir.jsonl')
      writeFileSync(irPath, records.map((r) => JSON.stringify(r)).join('\n'))
      const docsPath = path.join(outDir, 'atp-documents.json')
      writeFileSync(
        docsPath,
        JSON.stringify({ collection, documents }, null, 2),
      )

      io.log(
        `Ingested ${records.length} record(s) → ${documents.length} document(s) for "${collection}".`,
      )
      io.log(
        `Wrote ${path.relative(options.cwd, irPath)} and ${path.relative(options.cwd, docsPath)}.`,
      )
      io.log(
        `Import with: tanstack-cms import ${path.relative(options.cwd, docsPath)}`,
      )
      return 0
    } catch (e) {
      io.error(e instanceof Error ? e.message : String(e))
      return 1
    }
  }

  if (sub === 'publish') {
    const [collection, id] = options.args ?? []
    if (!collection || !id) {
      io.error('Usage: tanstack-cms atproto publish <collection> <id>')
      return 2
    }
    let core
    try {
      core = (await loadCms(options.cwd, options.config)).core
    } catch (e) {
      io.error(e instanceof Error ? e.message : String(e))
      return 1
    }
    try {
      const doc = (
        await core.getAs(core.publicContext(), {
          collection,
          id,
          populate: false,
        })
      )?.doc
      if (!doc) {
        io.error(`No published document: ${collection}/${id}`)
        return 1
      }
      const client = await makeClient()
      const result = await publishDocument({
        doc,
        mapping: {
          enabled: true,
          ...(process.env.ATP_LINK_BASE
            ? { linkBase: process.env.ATP_LINK_BASE }
            : {}),
          thread: true,
        },
        deps: { client },
      })
      if (result.action === 'skipped') {
        io.log(`Skipped: ${result.reason ?? 'nothing to post'}.`)
      } else {
        io.log(
          `Published ${collection}/${id} → ${result.uri}${
            result.threadUris?.length
              ? ` (+${result.threadUris.length} thread post(s))`
              : ''
          }.`,
        )
      }
      return 0
    } catch (e) {
      io.error(e instanceof Error ? e.message : String(e))
      return 1
    } finally {
      await core.closeStore()
    }
  }

  io.error(`Unknown atproto subcommand: ${sub}.\n\n${USAGE}`)
  return 2
}
