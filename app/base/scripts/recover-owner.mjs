// Offline maintenance only. Stop Base first. Password comes from stdin.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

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
if (!existsSync(join(dir, 'cms.db')))
  throw new Error('No existing shop database found.')
const db = new DatabaseSync(join(dir, 'cms.db'), { open: true })
try {
  db.exec('BEGIN IMMEDIATE')
  const user = db
    .prepare('SELECT id FROM auth_users WHERE email = ?')
    .get(email)
  if (!user)
    throw new Error(
      'No existing account matches that email. Recovery never creates an account.',
    )
  db.prepare(
    "UPDATE auth_users SET password_hash = ?, role = 'admin', disabled_at = NULL, invite_token_hash = NULL, invite_expires_at = NULL, updated_at = ? WHERE id = ?",
  ).run(
    `scrypt$16384$8$1$${salt.toString('hex')}$${hash}`,
    new Date().toISOString(),
    user.id,
  )
  db.prepare('DELETE FROM user_roles WHERE user_id = ? OR email = ?').run(
    user.id,
    email,
  )
  db.prepare(
    'INSERT INTO audit (id, actor, at, action, target) VALUES (?, ?, ?, ?, ?)',
  ).run(
    randomUUID(),
    'offline-maintenance',
    new Date().toISOString(),
    'base.owner.recovered',
    user.id,
  )
  db.exec('COMMIT')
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
  if (db.isTransaction) db.exec('ROLLBACK')
  throw error
} finally {
  db.close()
}
