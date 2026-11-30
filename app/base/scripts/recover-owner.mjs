// Offline maintenance only. Stop Base first. Password comes from stdin.
//
// Base runs on the embedded PGlite engine (a directory under CMS_DATA_DIR, not a
// SQLite file). The CMS store keeps each auth user's fields in a `record` JSONB
// column and prefixes its tables (default `cms_`); this script reopens that
// database offline and rewrites the owner's record so a locked-out operator can
// regain admin access, then rotates the session secret to invalidate old cookies.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const email = process.argv[2]?.trim().toLowerCase()
if (!email)
  throw new Error(
    'Usage: node scripts/recover-owner.mjs owner@example.com < password-input',
  )
const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
if (password.length < 8 || password.length > 200)
  throw new Error('Password must contain 8–200 characters.')
const salt = randomBytes(16)
const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString(
  'hex',
)

const dir = process.env.CMS_DATA_DIR ?? '.data'
const dataDir = join(dir, 'pglite')
if (!existsSync(dataDir)) throw new Error('No existing shop database found.')

const db = await PGlite.create({ dataDir })
try {
  // Tables carry the store's prefix (default `cms_`); discover it so this works
  // regardless of how the instance was configured.
  const { rows: tables } = await db.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name LIKE '%auth_users'`,
  )
  const authTable = tables[0]?.table_name
  if (!authTable) throw new Error('No existing shop database found.')
  const prefix = authTable.slice(0, -'auth_users'.length)

  await db.query('BEGIN')
  const { rows } = await db.query(
    `SELECT record FROM ${authTable} WHERE email = $1`,
    [email],
  )
  const record = rows[0]?.record
  if (!record)
    throw new Error(
      'No existing account matches that email. Recovery never creates an account.',
    )

  const now = new Date().toISOString()
  const recovered = {
    ...record,
    passwordHash: `scrypt$16384$8$1$${salt.toString('hex')}$${hash}`,
    role: 'admin',
    updatedAt: now,
  }
  // Clear the disabled flag and any pending invite/reset so the owner can sign in.
  delete recovered.disabledAt
  delete recovered.inviteTokenHash
  delete recovered.inviteExpiresAt

  await db.query(
    `UPDATE ${authTable} SET record = $1::jsonb, invite_token_hash = NULL WHERE id = $2`,
    [JSON.stringify(recovered), record.id],
  )
  await db.query(
    `DELETE FROM ${prefix}user_roles WHERE user_id = $1 OR email = $2`,
    [record.id, email],
  )
  const audit = {
    id: randomUUID(),
    actor: 'offline-maintenance',
    at: now,
    action: 'base.owner.recovered',
    target: record.id,
  }
  await db.query(
    `INSERT INTO ${prefix}audit (id, collection, doc_id, record, at, change_set)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
    [audit.id, null, null, JSON.stringify(audit), now, null],
  )
  await db.query('COMMIT')

  if (!process.env.CMS_AUTH_SECRET)
    writeFileSync(
      join(dir, 'auth-secret'),
      randomBytes(48).toString('base64url'),
      { mode: 0o600 },
    )
  console.log(
    'Owner recovered. ' +
      (process.env.CMS_AUTH_SECRET
        ? 'Rotate CMS_AUTH_SECRET before restarting Base.'
        : 'Session secret rotated; all existing cookies are invalid.'),
  )
} catch (error) {
  await db.query('ROLLBACK').catch(() => {})
  throw error
} finally {
  await db.close()
}
