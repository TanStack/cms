// Local validation of the headless-api Kody variant (spec §3.1) against a real
// Postgres via createPostgresStorage + the pg driver — the prod storage path,
// minus the workerd/U2 question which can't be tested off-platform.
//
// Proves: entry.ts `{ fetch }` handler + Postgres storage substitution (D2) +
// header-role auth (D5) + governance staging/approval + the two jobs (D6).
//
// Run from this package dir:  CMS_DATABASE_URL=… tsx scripts/local-smoke.mts
import entry from '../src/entry.ts'
import { outboxDrain, schedulerTick } from '../src/jobs.ts'
import {
  approve,
  closeStore,
  getAs,
  listPending,
  systemContext,
} from '@tanstack/cms-core/server'

const ops = 'http://localhost/api/cms/v1/ops'
let failures = 0
function check(label: string, ok: boolean, detail?: unknown) {
  console.log(
    `${ok ? '✅' : '❌'} ${label}${detail !== undefined && !ok ? ` — ${JSON.stringify(detail)}` : ''}`,
  )
  if (!ok) failures++
}

async function post(op: string, role: string, body: unknown) {
  return entry.fetch(
    new Request(`${ops}/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cms-role': role },
      body: JSON.stringify(body),
    }),
  )
}

// 0. Seed: a fresh store is seeded on first registration (spec §8).
await entry.fetch(new Request(`${ops}/noop`, { method: 'GET' })).catch(() => {})
const seeded =
  (
    await getAs(systemContext('smoke'), {
      collection: 'contentItem',
      id: 'welcome',
      staged: false,
      populate: false,
    })
  )?.doc ?? null
check(
  'seed document present on fresh store',
  seeded?.title === 'Welcome',
  seeded,
)

// 1. Editor stages a write over REST (header-role auth) through the fetch entry.
const writeRes = await post('save_document', 'editor', {
  collection: 'contentItem',
  id: 'item-smoke',
  doc: { title: 'Smoke Item', channel: 'ios', priority: 2 },
  create: true,
})
check('editor save_document accepted (2xx)', writeRes.ok, writeRes.status)

// 2. Viewer is denied the same write.
const viewerRes = await post('save_document', 'viewer', {
  collection: 'contentItem',
  id: 'item-denied',
  doc: { title: 'Denied' },
  create: true,
})
check('viewer write denied (403)', viewerRes.status === 403, viewerRes.status)

// 3. Governance: the editor write is staged, invisible before approval.
const pending = await listPending()
check(
  'write is staged in governance (>=1 pending)',
  pending.length >= 1,
  pending.length,
)
const beforeApprove =
  (
    await getAs(systemContext('smoke'), {
      collection: 'contentItem',
      id: 'item-smoke',
      staged: false,
      populate: false,
    })
  )?.doc ?? null
check('staged doc invisible before approval', beforeApprove === null)

// 4. Approve, then the doc is readable from Postgres.
for (const p of pending) await approve(p.id)
const committed =
  (
    await getAs(systemContext('smoke'), {
      collection: 'contentItem',
      id: 'item-smoke',
      staged: false,
      populate: false,
    })
  )?.doc ?? null
check(
  'doc readable after approval',
  committed?.title === 'Smoke Item',
  committed,
)

// 5. The two Kody jobs run without throwing (they resolve storage internally).
try {
  await outboxDrain()
  await schedulerTick()
  check('cms-outbox-drain + cms-scheduler-tick ran', true)
} catch (err) {
  check('cms-outbox-drain + cms-scheduler-tick ran', false, String(err))
}

await closeStore()
console.log(failures === 0 ? '\nSMOKE PASS' : `\nSMOKE FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
