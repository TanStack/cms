/**
 * Versioned schema migrations for SQLite-dialect storage.
 *
 * The applied version lives in `meta.schema_version`. Each migration runs in
 * its own transaction and bumps the version on success, so an interrupted
 * upgrade resumes where it stopped. Migration 1 is idempotent on purpose:
 * databases created before versioning existed (no `schema_version` row) are
 * adopted in place.
 */
import type { SqlDriver, SqlExecutor } from './sql-driver'

export interface SqlMigration {
  version: number
  name: string
  up: (db: SqlExecutor) => Promise<void>
}

const SEARCH_SCHEMA = `
  CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts
    USING fts5(title, body, collection UNINDEXED, tokenize='trigram');
  CREATE TRIGGER IF NOT EXISTS documents_fts_ai AFTER INSERT ON documents BEGIN
    INSERT INTO documents_fts (rowid, title, body, collection)
    VALUES (new.rowid, new.title, new.doc, new.collection);
  END;
  CREATE TRIGGER IF NOT EXISTS documents_fts_ad AFTER DELETE ON documents BEGIN
    DELETE FROM documents_fts WHERE rowid = old.rowid;
  END;
  CREATE TRIGGER IF NOT EXISTS documents_fts_au AFTER UPDATE ON documents BEGIN
    DELETE FROM documents_fts WHERE rowid = old.rowid;
    INSERT INTO documents_fts (rowid, title, body, collection)
    VALUES (new.rowid, new.title, new.doc, new.collection);
  END;`

async function createSearchIndex(db: SqlExecutor): Promise<boolean> {
  const compiled = await db.get<{ enabled: number }>(
    `SELECT sqlite_compileoption_used('ENABLE_FTS5') AS enabled`,
  )
  if (compiled?.enabled !== 1) return false
  try {
    await db.exec(SEARCH_SCHEMA)
    return true
  } catch (error) {
    if (
      error instanceof Error &&
      /no such module: fts5|no such tokenizer: trigram/i.test(error.message)
    )
      return false
    throw error
  }
}

export async function ensureSqlSearchIndex(driver: SqlDriver): Promise<void> {
  await driver.transaction(async (tx) => {
    const compiled = await tx.get<{ enabled: number }>(
      `SELECT sqlite_compileoption_used('ENABLE_FTS5') AS enabled`,
    )
    const current = await tx.get<{ value: string }>(
      `SELECT value FROM meta WHERE key = 'search_backend'`,
    )
    let enabled = compiled?.enabled === 1
    if (enabled && current?.value === 'fts5') return
    if (enabled) enabled = await createSearchIndex(tx)
    if (enabled) {
      await tx.exec(
        `DELETE FROM documents_fts; INSERT INTO documents_fts (rowid, title, body, collection) SELECT rowid, title, doc, collection FROM documents;`,
      )
    } else {
      await tx.exec(
        `DROP TRIGGER IF EXISTS documents_fts_ai; DROP TRIGGER IF EXISTS documents_fts_ad; DROP TRIGGER IF EXISTS documents_fts_au;`,
      )
    }
    await tx.run(
      `INSERT OR REPLACE INTO meta (key, value) VALUES ('search_backend', ?)`,
      [enabled ? 'fts5' : 'scan'],
    )
  })
}

async function columnNames(
  db: SqlExecutor,
  table: string,
): Promise<Set<string>> {
  const rows = await db.all<{ name: string }>(`PRAGMA table_info(${table})`)
  return new Set(rows.map((r) => r.name))
}

async function addColumns(
  db: SqlExecutor,
  table: string,
  columns: Array<[string, string]>,
): Promise<void> {
  const existing = await columnNames(db, table)
  for (const [name, def] of columns) {
    if (!existing.has(name)) {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`)
    }
  }
}

/**
 * Version of the field-level-localization migration. Kept as a single named
 * constant (not inlined) so a later integration step can renumber it in one
 * place if another branch also claims the next integer.
 */
const FIELD_I18N_MIGRATION_VERSION = 13

export const SQL_MIGRATIONS: Array<SqlMigration> = [
  {
    version: 1,
    name: 'core tables, denormalized document columns, FTS5 index',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS documents (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          doc TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          published INTEGER NOT NULL DEFAULT 0,
          locale TEXT NOT NULL DEFAULT 'en',
          slug TEXT,
          title TEXT,
          publish_at TEXT,
          PRIMARY KEY (collection, id)
        );
        CREATE TABLE IF NOT EXISTS pending (
          id TEXT PRIMARY KEY,
          collection TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          type TEXT NOT NULL,
          before_doc TEXT,
          after_doc TEXT NOT NULL,
          actor TEXT NOT NULL,
          instruction TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit (
          id TEXT PRIMARY KEY,
          collection TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          type TEXT NOT NULL,
          actor TEXT NOT NULL,
          decision TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS revisions (
          id TEXT PRIMARY KEY,
          collection TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          doc TEXT NOT NULL,
          actor TEXT NOT NULL,
          summary TEXT,
          created_at TEXT NOT NULL
        );
      `)
      // Pre-versioning databases may predate the denormalized columns.
      await addColumns(db, 'documents', [
        ['published', `INTEGER NOT NULL DEFAULT 0`],
        ['locale', `TEXT NOT NULL DEFAULT 'en'`],
        ['slug', 'TEXT'],
        ['title', 'TEXT'],
        ['publish_at', 'TEXT'],
      ])
      await db.exec(`
        CREATE INDEX IF NOT EXISTS idx_documents_collection ON documents (collection);
        CREATE INDEX IF NOT EXISTS idx_documents_published ON documents (collection, published);
        CREATE INDEX IF NOT EXISTS idx_documents_locale ON documents (collection, locale);
        CREATE INDEX IF NOT EXISTS idx_documents_slug ON documents (collection, slug);
        CREATE INDEX IF NOT EXISTS idx_documents_publish_at ON documents (publish_at);
        CREATE INDEX IF NOT EXISTS idx_pending_lookup ON pending (collection, doc_id);
        CREATE INDEX IF NOT EXISTS idx_revisions_lookup ON revisions (collection, doc_id, revision DESC);
      `)
      // Trigram FTS5 keeps substring-search semantics while staying indexed.
      // Plain DELETEs (not the FTS5 'delete' command) keep the triggers
      // portable across SQLite builds.
      await createSearchIndex(db)
      // Backfill rows written before the denormalized columns existed. The
      // engine's `reindexDocuments()` recomputes these exactly (title/slug
      // field names are per-collection config the database doesn't know).
      await db.exec(`
        UPDATE documents SET
          published = COALESCE(json_extract(doc, '$.published'), 0) != 0,
          locale = COALESCE(NULLIF(json_extract(doc, '$.locale'), ''), 'en'),
          slug = NULLIF(ltrim(COALESCE(json_extract(doc, '$.slug'), ''), '/'), ''),
          title = COALESCE(json_extract(doc, '$.title'), id),
          publish_at = NULLIF(json_extract(doc, '$.publishAt'), '')
        WHERE title IS NULL;
      `)
    },
  },
  {
    version: 2,
    name: 'pending source + base revision, media metadata, API keys',
    up: async (db) => {
      await addColumns(db, 'pending', [
        ['source', `TEXT NOT NULL DEFAULT 'agent'`],
        ['base_revision', 'INTEGER'],
      ])
      await db.exec(`
        CREATE TABLE IF NOT EXISTS media (
          id TEXT PRIMARY KEY,
          key TEXT NOT NULL,
          filename TEXT NOT NULL,
          ext TEXT NOT NULL,
          mime TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          width INTEGER,
          height INTEGER,
          alt TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_media_created ON media (created_at DESC);
        CREATE TABLE IF NOT EXISTS api_keys (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          prefix TEXT NOT NULL,
          hash TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL,
          collections TEXT,
          created_at TEXT NOT NULL,
          last_used_at TEXT,
          revoked_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_audit_at ON audit (at DESC);
      `)
    },
  },
  {
    version: 3,
    name: 'scheduled unpublish',
    up: async (db) => {
      await addColumns(db, 'documents', [['unpublish_at', 'TEXT']])
      await db.exec(`
        UPDATE documents
          SET unpublish_at = NULLIF(json_extract(doc, '$.unpublishAt'), '');
        CREATE INDEX IF NOT EXISTS idx_documents_unpublish_at
          ON documents (unpublish_at) WHERE unpublish_at IS NOT NULL;
      `)
    },
  },
  {
    version: 4,
    name: 'index for the admin list default sort',
    up: async (db) => {
      await db.exec(
        `CREATE INDEX IF NOT EXISTS idx_documents_updated ON documents (collection, updated_at)`,
      )
    },
  },
  {
    version: 5,
    name: 'unique revision numbers per document',
    up: async (db) => {
      // Single-process writes are serialized, so revision numbers are already
      // unique. This constraint is a backstop: if two processes ever share one
      // database file, a colliding revision hard-fails instead of silently
      // overwriting history (a lost update). Clean databases are unaffected.
      await db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_revisions_unique ON revisions (collection, doc_id, revision)`,
      )
    },
  },
  {
    version: 6,
    name: 'one pending proposal per document',
    up: async (db) => {
      await db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_unique ON pending (collection, doc_id)`,
      )
    },
  },
  {
    version: 7,
    name: 'versioned pending proposals',
    up: async (db) => {
      await addColumns(db, 'pending', [
        ['proposal_version', 'INTEGER NOT NULL DEFAULT 0'],
      ])
    },
  },
  {
    version: 8,
    name: 'async event outbox, dead letters, and cron schedules',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS events (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          collection TEXT,
          doc_id TEXT,
          actor TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          data TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at TEXT,
          causation_id TEXT,
          causation_depth INTEGER NOT NULL DEFAULT 0,
          claimed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_events_claim
          ON events (status, next_attempt_at);
        CREATE TABLE IF NOT EXISTS event_dead_letters (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          collection TEXT,
          doc_id TEXT,
          actor TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          data TEXT NOT NULL,
          attempts INTEGER NOT NULL,
          causation_id TEXT,
          error TEXT NOT NULL,
          failed_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_event_dead_letters_failed
          ON event_dead_letters (failed_at DESC);
        CREATE TABLE IF NOT EXISTS event_schedules (
          id TEXT PRIMARY KEY,
          handler_id TEXT NOT NULL,
          cron TEXT NOT NULL,
          next_run_at TEXT NOT NULL,
          payload TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_event_schedules_due
          ON event_schedules (next_run_at);
      `)
    },
  },
  {
    version: 9,
    name: 'user->role mappings and DB-auth users',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS user_roles (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          email TEXT,
          role TEXT NOT NULL,
          collections TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_user_roles_user_id
          ON user_roles (user_id) WHERE user_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_user_roles_email
          ON user_roles (email) WHERE email IS NOT NULL;
        CREATE TABLE IF NOT EXISTS auth_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT,
          password_hash TEXT,
          role TEXT NOT NULL,
          disabled_at TEXT,
          invite_token_hash TEXT,
          invite_expires_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_auth_users_invite
          ON auth_users (invite_token_hash) WHERE invite_token_hash IS NOT NULL;
      `)
    },
  },
  {
    version: 10,
    name: 'generalize audit entries beyond review decisions',
    up: async (db) => {
      // Audit entries can now record non-document admin actions. Add the
      // generic `action`/`target` columns; the doc-centric columns stay but
      // become nullable (non-document actions omit them). SQLite cannot drop a
      // NOT NULL constraint in place, so rebuild the table, preserving rows.
      // A partial database (e.g. a migration fixture starting above v1) may not
      // have an `audit` table yet; there is nothing to generalize there.
      const hasAudit = await db.all<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit'`,
      )
      if (hasAudit.length === 0) return
      await addColumns(db, 'audit', [
        ['action', 'TEXT'],
        ['target', 'TEXT'],
      ])
      await db.exec(`
        CREATE TABLE IF NOT EXISTS audit_new (
          id TEXT PRIMARY KEY,
          collection TEXT,
          doc_id TEXT,
          type TEXT,
          actor TEXT NOT NULL,
          decision TEXT,
          action TEXT,
          target TEXT,
          at TEXT NOT NULL
        );
        INSERT OR REPLACE INTO audit_new
          (id, collection, doc_id, type, actor, decision, action, target, at)
          SELECT id, collection, doc_id, type, actor, decision, action, target, at
          FROM audit;
        DROP TABLE audit;
        ALTER TABLE audit_new RENAME TO audit;
        CREATE INDEX IF NOT EXISTS idx_audit_at ON audit (at DESC);
      `)
    },
  },
  {
    version: 11,
    name: 'richer media metadata (kind, caption, credit, description, tags)',
    up: async (db) => {
      await addColumns(db, 'media', [
        ['kind', 'TEXT'],
        ['caption', 'TEXT'],
        ['credit', 'TEXT'],
        ['description', 'TEXT'],
        ['tags', 'TEXT'],
      ])
    },
  },
  {
    version: 12,
    name: 'soft delete (trash): deleted_at column',
    up: async (db) => {
      await addColumns(db, 'documents', [['deleted_at', 'TEXT']])
      await db.exec(`
        UPDATE documents
          SET deleted_at = NULLIF(json_extract(doc, '$.deletedAt'), '')
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_documents_deleted_at
          ON documents (collection, deleted_at);
      `)
    },
  },
  {
    // Field-level localization (`localized: true` fields) stores a per-locale
    // value map inside the JSON `doc` column, so no new tables or columns are
    // needed. The denormalized title/slug/locale columns are recomputed from
    // config on every write (and by `reindexDocuments()`), so a localized
    // title/slug tracks its default locale automatically. This entry reserves
    // the version and advances `schema_version`. Idempotent (may run on any
    // database); expand it here if a dedicated column is ever added.
    version: FIELD_I18N_MIGRATION_VERSION,
    name: 'field-level localization (per-locale value maps live in the JSON doc column)',
    up: async (db) => {
      await db.exec(`SELECT 1`)
    },
  },
  {
    version: 14,
    name: 'editorial comments + assignee index',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS comments (
          id TEXT PRIMARY KEY,
          collection TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          field_path TEXT,
          parent_id TEXT,
          author TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL,
          resolved INTEGER NOT NULL DEFAULT 0,
          resolved_by TEXT,
          resolved_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_comments_doc
          ON comments (collection, doc_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_comments_parent
          ON comments (parent_id);
      `)
      // Speed up the "assigned to me" content-list filter (a JSON field query).
      await db.exec(
        `CREATE INDEX IF NOT EXISTS idx_documents_assignee
           ON documents (collection, json_extract(doc, '$."_assignee"'))`,
      )
    },
  },
  {
    version: 15,
    name: 'assets as documents: migrate media rows into the asset collection',
    up: async (db) => {
      // Back-fill each legacy `media` row as a first-class `asset` document
      // (collection 'asset', id == media.id, doc = metadata + blobKey=key). The
      // bytes are untouched; the `media` table is kept for dual-read. Assets are
      // migrated as published (approved) and at revision 1. Only rows without an
      // existing asset document are inserted, so this is idempotent. Apps that
      // override `assets.collection` keep serving via the media-table fallback.
      const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`
      // Build the asset doc JSON from the media row, dropping null/empty fields.
      const docJson = `json_patch(
        json_object(
          'kind', COALESCE(m.kind, 'image'),
          'blobKey', m.key,
          'filename', m.filename,
          'mime', m.mime,
          'sizeBytes', m.size_bytes,
          '_revision', 1,
          '_updatedAt', m.created_at,
          '_contentVersion', 0,
          'published', json('true')
        ),
        json_object(
          'alt', m.alt,
          'caption', m.caption,
          'credit', m.credit,
          'description', m.description,
          'width', m.width,
          'height', m.height,
          'tags', CASE WHEN m.tags IS NOT NULL AND m.tags <> ''
                       THEN json(m.tags) ELSE NULL END
        )
      )`
      await db.exec(`
        INSERT INTO documents
          (collection, id, doc, updated_at, published, locale, slug, title,
           publish_at, unpublish_at, deleted_at)
        SELECT
          'asset', m.id, ${docJson}, m.created_at, 1, 'en', NULL, m.filename,
          NULL, NULL, NULL
        FROM media m
        WHERE NOT EXISTS (
          SELECT 1 FROM documents d
          WHERE d.collection = 'asset' AND d.id = m.id
        );
        -- A revision row so history/restore work for migrated assets.
        INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at)
        SELECT
          'mig-asset-' || d.id, 'asset', d.id, 1, d.doc, 'migration',
          'Migrated from media table', ${NOW}
        FROM documents d
        WHERE d.collection = 'asset'
          AND NOT EXISTS (
            SELECT 1 FROM revisions r
            WHERE r.collection = 'asset' AND r.doc_id = d.id
          );
      `)
    },
  },
  {
    version: 16,
    name: 'document state: workflow state and schedule on change sets, transitions on audit',
    up: async (db) => {
      if ((await columnNames(db, 'pending')).size) {
        await addColumns(db, 'pending', [
          ['workflow_strategy', 'TEXT'],
          ['workflow_state', 'TEXT'],
          ['publish_at', 'TEXT'],
        ])
        await db.exec(
          `CREATE INDEX IF NOT EXISTS idx_pending_publish_at ON pending(publish_at) WHERE publish_at IS NOT NULL`,
        )
      }
      if ((await columnNames(db, 'audit')).size) {
        await addColumns(db, 'audit', [
          ['change_set', 'TEXT'],
          ['from_state', 'TEXT'],
          ['to_state', 'TEXT'],
          ['effects', 'TEXT'],
          ['reason', 'TEXT'],
        ])
      }
    },
  },
  {
    // Version 16 is 4b's change-set state (#29); this one is numbered after it.
    version: 17,
    name: 'locators: one per collection, locale and locator',
    up: async (db) => {
      // Empty on purpose: the engine fills it on first use
      // (`ensureLocatorIndex`), with each collection's locatorStrategy.
      await db.exec(`
        CREATE TABLE IF NOT EXISTS locators (
          collection TEXT NOT NULL,
          locale TEXT NOT NULL,
          locator TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          PRIMARY KEY (collection, locale, locator)
        );
        CREATE INDEX IF NOT EXISTS idx_locators_doc ON locators (collection, doc_id);
      `)
    },
  },
]

export const LATEST_SCHEMA_VERSION =
  SQL_MIGRATIONS[SQL_MIGRATIONS.length - 1]?.version ?? 0

export async function currentSchemaVersion(db: SqlExecutor): Promise<number> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  )
  const row = await db.get<{ value: string }>(
    `SELECT value FROM meta WHERE key = 'schema_version'`,
  )
  return row ? Number(row.value) || 0 : 0
}

/** Apply every pending migration in order. Returns the versions applied. */
export async function runSqlMigrations(
  driver: SqlDriver,
  migrations: Array<SqlMigration> = SQL_MIGRATIONS,
): Promise<Array<number>> {
  const applied: Array<number> = []
  const from = await currentSchemaVersion(driver)
  for (const migration of migrations) {
    if (migration.version <= from) continue
    await driver.transaction(async (tx) => {
      await migration.up(tx)
      await tx.run(
        `INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`,
        [String(migration.version)],
      )
    })
    applied.push(migration.version)
  }
  return applied
}
