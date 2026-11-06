/**
 * `import_people` app operation (§7): parses a Summit speaker-map Markdown
 * table and stages `organisation`, `person`, `talk`, and `personSource`
 * creates through `stageWrite()` under `actor: 'import'` so even bulk imports
 * go through the review queue ("even our seed data went through governance").
 *
 * Expected Markdown table columns (case-insensitive header match):
 * | Name | Role / Org | Talk | Tier | Hook | Source URL | Photo |
 */
import { z } from 'zod'
import { defineOp, slugify } from '@tanstack/cms-core'

export interface ParsedSpeakerRow {
  name: string
  roleOrg: string
  role?: string
  orgName?: string
  talkTitle?: string
  tier: 'tier-1' | 'tier-2' | 'tier-3' | 'unranked'
  tags: Array<string>
  hook?: string
  sourceUrl?: string
  photo?: string
}

function normalizeTier(raw: string): {
  tier: 'tier-1' | 'tier-2' | 'tier-3' | 'unranked'
  tags: Array<string>
} {
  const lower = raw.toLowerCase().trim()
  const tags: Array<string> = ['summit-2026']
  if (lower.includes('co-panelist') || lower.includes('already in the room')) {
    tags.push('co-panelist', 'already-met')
  }
  if (lower.includes('1') || lower.includes('already in the room')) {
    tags.push('tier-1')
    return { tier: 'tier-1', tags }
  }
  if (lower.includes('2')) {
    tags.push('tier-2')
    return { tier: 'tier-2', tags }
  }
  if (lower.includes('3')) {
    tags.push('tier-3')
    return { tier: 'tier-3', tags }
  }
  return { tier: 'unranked', tags }
}

function splitRoleOrg(roleOrg: string): { role?: string; orgName?: string } {
  const clean = roleOrg.trim()
  if (!clean) return {}
  for (const sep of [' at ', ', ', ' @ ', ' - ', ' — ']) {
    const idx = clean.indexOf(sep)
    if (idx > 0) {
      return {
        role: clean.slice(0, idx).trim(),
        orgName: clean.slice(idx + sep.length).trim(),
      }
    }
  }
  return { role: clean }
}

export function parseSpeakerMapMarkdown(
  markdown: string,
): Array<ParsedSpeakerRow> {
  const lines = markdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && l.endsWith('|'))
  if (lines.length < 2) return []

  const splitRow = (line: string) =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim())

  const headers = splitRow(lines[0]!).map((h) => h.toLowerCase())
  const colIndex = (candidates: Array<string>) =>
    headers.findIndex((h) => candidates.some((c) => h.includes(c)))

  const nameIdx = colIndex(['name', 'speaker'])
  const roleIdx = colIndex(['role', 'org', 'what they do', 'headline'])
  const talkIdx = colIndex(['talk', 'title', 'session'])
  const tierIdx = colIndex(['tier', 'priority'])
  const hookIdx = colIndex(['hook', 'why', 'note'])
  const urlIdx = colIndex(['source', 'url', 'link', 'page'])
  const photoIdx = colIndex(['photo', 'headshot', 'image', 'avatar'])

  if (nameIdx === -1) return []

  const rows: Array<ParsedSpeakerRow> = []
  for (let i = 1; i < lines.length; i++) {
    const cells = splitRow(lines[i]!)
    // Skip separator row `|---|---|`
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue
    const name = (cells[nameIdx] ?? '').replace(/\*\*/g, '').trim()
    if (!name) continue
    const roleOrg = roleIdx >= 0 ? (cells[roleIdx] ?? '').trim() : ''
    const talkTitle = talkIdx >= 0 ? (cells[talkIdx] ?? '').trim() : ''
    const tierRaw = tierIdx >= 0 ? (cells[tierIdx] ?? '').trim() : ''
    const hook = hookIdx >= 0 ? (cells[hookIdx] ?? '').trim() : ''
    const sourceUrl = urlIdx >= 0 ? (cells[urlIdx] ?? '').trim() : ''
    const photo = photoIdx >= 0 ? (cells[photoIdx] ?? '').trim() : ''

    const { tier, tags } = normalizeTier(tierRaw)
    const { role, orgName } = splitRoleOrg(roleOrg)

    rows.push({
      name,
      roleOrg:
        roleOrg ||
        (talkTitle ? `Speaker — ${talkTitle}` : 'Conference speaker'),
      ...(role ? { role } : {}),
      ...(orgName ? { orgName } : {}),
      ...(talkTitle ? { talkTitle } : {}),
      tier,
      tags,
      ...(hook ? { hook } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(photo ? { photo } : {}),
    })
  }
  return rows
}

export const importPeopleOp = defineOp({
  name: 'import_people',
  method: 'POST',
  access: 'content.write',
  agent: { kind: 'write' },
  description:
    'Import a Markdown speaker-map table into staged organisation, person, talk, and personSource documents for human review.',
  input: z.object({
    markdown: z
      .string()
      .min(1)
      .describe('Markdown table of speakers to stage for review.'),
    eventId: z
      .string()
      .default('ai-coding-summit-2026')
      .describe('Target event document id for imported talks.'),
  }),
  run: async (input) => {
    const { stageWrite, systemContext, getAs } =
      await import('@tanstack/cms-core/server')
    // Whether each record exists decides between staging a create and an update.
    const existing = systemContext('import_people: create or update')
    const parsed = parseSpeakerMapMarkdown(input.markdown)
    const today = new Date().toISOString().slice(0, 10)
    const stagedPeople: Array<string> = []
    const stagedOrgs: Array<string> = []
    const stagedTalks: Array<string> = []
    const stagedSources: Array<string> = []

    for (const row of parsed) {
      const personId = slugify(row.name)
      if (!personId) continue

      let orgId: string | undefined
      if (row.orgName) {
        orgId = slugify(row.orgName)
        if (orgId) {
          const existingOrg =
            (
              await getAs(existing, {
                collection: 'organisation',
                id: orgId,
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          if (!existingOrg && !stagedOrgs.includes(orgId)) {
            await stageWrite({
              collection: 'organisation',
              docId: orgId,
              type: 'create',
              doc: {
                name: row.orgName,
                whatTheyDo: `${row.orgName} (imported from speaker map)`,
                published: true,
              },
              actor: 'import',
              instruction: `Import organisation ${row.orgName} from speaker map`,
            })
            stagedOrgs.push(orgId)
          }
        }
      }

      const existingPerson =
        (
          await getAs(existing, {
            collection: 'person',
            id: personId,
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      const existingGroups = Array.isArray(existingPerson?.groups)
        ? (existingPerson.groups as Array<string>)
        : []
      const nextGroups = existingGroups.includes(input.eventId)
        ? existingGroups
        : [...existingGroups, input.eventId]
      const headline = row.talkTitle
        ? `${row.roleOrg} — "${row.talkTitle}"`
        : row.roleOrg
      await stageWrite({
        collection: 'person',
        docId: personId,
        type: existingPerson ? 'update' : 'create',
        doc: {
          ...(existingPerson ?? {}),
          name: row.name,
          headline,
          ...(orgId ? { org: orgId } : {}),
          groups: nextGroups,
          ...(row.role ? { role: row.role } : {}),
          ...(row.photo ? { photo: row.photo } : {}),
          tier: row.tier,
          tags: row.tags,
          enrichmentStatus: 'new',
          published: true,
        },
        actor: 'import',
        instruction: `Import speaker ${row.name} (${row.tier})`,
      })
      stagedPeople.push(personId)

      if (row.talkTitle) {
        const talkId = `talk-${personId}`
        const existingTalk =
          (
            await getAs(existing, {
              collection: 'talk',
              id: talkId,
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        await stageWrite({
          collection: 'talk',
          docId: talkId,
          type: existingTalk ? 'update' : 'create',
          doc: {
            title: row.talkTitle,
            speaker: personId,
            event: input.eventId,
            ...(row.hook ? { hook: row.hook } : {}),
            published: true,
          },
          actor: 'import',
          instruction: `Import talk for ${row.name}`,
        })
        const roleId = `role-${input.eventId}-${personId}`
        const existingRole =
          (
            await getAs(existing, {
              collection: 'eventRole',
              id: roleId,
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        const priority =
          row.tier === 'tier-1'
            ? 'high'
            : row.tier === 'tier-2'
              ? 'medium'
              : row.tier === 'tier-3'
                ? 'low'
                : 'unranked'
        await stageWrite({
          collection: 'eventRole',
          docId: roleId,
          type: existingRole ? 'update' : 'create',
          doc: {
            person: personId,
            group: input.eventId,
            role: row.tags.includes('co-panelist') ? 'panel' : 'speaker',
            title: row.talkTitle,
            ...(row.hook ? { hook: row.hook } : {}),
            priority,
            published: true,
          },
          actor: 'import',
          instruction: `Import event role for ${row.name}`,
        })
        stagedTalks.push(talkId)
      }

      if (row.sourceUrl) {
        const sourceId = `src-${personId}-headline`
        const existingSource =
          (
            await getAs(existing, {
              collection: 'personSource',
              id: sourceId,
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        await stageWrite({
          collection: 'personSource',
          docId: sourceId,
          type: existingSource ? 'update' : 'create',
          doc: {
            person: personId,
            field: 'headline',
            sourceUrl: row.sourceUrl,
            fetchedAt: today,
            confidence: 'high',
            note: 'Imported from Summit speaker target map',
            published: true,
          },
          actor: 'import',
          instruction: `Import provenance for ${row.name}`,
        })
        stagedSources.push(sourceId)
      }
    }

    return {
      importedCount: stagedPeople.length,
      stagedPeople,
      stagedOrgs,
      stagedTalks,
      stagedSources,
    }
  },
})
