import { identifier } from './query'
import type { PgClientLike } from './types'

export interface MigrationContext {
  client: PgClientLike
  /** Quoted table/function name, including this adapter's prefix. */
  table: (name: string) => string
}

export interface PostgresMigration {
  version: number
  name: string
  up: (context: MigrationContext) => Promise<void>
  down: (context: MigrationContext) => Promise<void>
}

export const POSTGRES_MIGRATIONS: ReadonlyArray<PostgresMigration> = [
  {
    version: 1,
    name: 'documents, workflow, media, keys, trigram search, and outbox',
    async up({ client, table: t }) {
      // Different CMS prefixes can bootstrap the same database concurrently.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext('tanstack-cms:pg_trgm'))",
      )
      await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')
      await client.query(`
      CREATE TABLE ${t('documents')} (
        collection TEXT NOT NULL, id TEXT NOT NULL, doc JSONB NOT NULL,
        doc_text TEXT NOT NULL, index_data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
        published BOOLEAN GENERATED ALWAYS AS ((index_data->>'published')::boolean) STORED NOT NULL,
        locale TEXT GENERATED ALWAYS AS (index_data->>'locale') STORED NOT NULL,
        slug TEXT GENERATED ALWAYS AS (index_data->>'slug') STORED,
        title TEXT GENERATED ALWAYS AS (index_data->>'title') STORED NOT NULL,
        publish_at TIMESTAMPTZ, unpublish_at TIMESTAMPTZ,
        translation_collection TEXT, translation_of TEXT,
        PRIMARY KEY (collection, id),
        FOREIGN KEY (translation_collection, translation_of) REFERENCES ${t('documents')}(collection, id)
          ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED
      );
      CREATE INDEX ${t('idx_published')} ON ${t('documents')}(collection, published);
      CREATE INDEX ${t('idx_locale')} ON ${t('documents')}(collection, locale);
      CREATE INDEX ${t('idx_slug')} ON ${t('documents')}(collection, slug);
      CREATE INDEX ${t('idx_publish_at')} ON ${t('documents')}(publish_at) WHERE published = FALSE;
      CREATE INDEX ${t('idx_unpublish_at')} ON ${t('documents')}(unpublish_at) WHERE published = TRUE;
      CREATE INDEX ${t('idx_translation')} ON ${t('documents')}(translation_collection, translation_of);
      CREATE INDEX ${t('idx_search_title')} ON ${t('documents')} USING gin(title gin_trgm_ops);
      CREATE INDEX ${t('idx_search_body')} ON ${t('documents')} USING gin(doc_text gin_trgm_ops);

      CREATE TABLE ${t('pending')} (
        id TEXT PRIMARY KEY, collection TEXT NOT NULL, doc_id TEXT NOT NULL,
        document_id TEXT, record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL,
        sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
        CHECK (document_id IS NULL OR document_id = doc_id),
        CHECK (document_id IS NOT NULL OR record->>'type' = 'create'),
        FOREIGN KEY (collection, document_id) REFERENCES ${t('documents')}(collection, id) ON DELETE CASCADE
      );
      CREATE INDEX ${t('idx_pending')} ON ${t('pending')}(collection, doc_id);
      CREATE TABLE ${t('revisions')} (
        id TEXT PRIMARY KEY, collection TEXT NOT NULL, doc_id TEXT NOT NULL,
        revision INTEGER NOT NULL, record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL,
        UNIQUE (collection, doc_id, revision),
        FOREIGN KEY (collection, doc_id) REFERENCES ${t('documents')}(collection, id) ON DELETE CASCADE
      );
      CREATE TABLE ${t('audit')} (
        id TEXT PRIMARY KEY, collection TEXT NOT NULL, doc_id TEXT NOT NULL,
        record JSONB NOT NULL, at TIMESTAMPTZ NOT NULL,
        sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
      );
      CREATE TABLE ${t('media')} (
        id TEXT PRIMARY KEY, record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL,
        sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
      );
      CREATE TABLE ${t('api_keys')} (
        id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE ${t('meta')} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE ${t('events')} (
        id TEXT PRIMARY KEY, collection TEXT, doc_id TEXT,
        record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL,
        available_at TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        CHECK ((collection IS NULL) = (doc_id IS NULL)),
        FOREIGN KEY (collection, doc_id) REFERENCES ${t('documents')}(collection, id) ON DELETE CASCADE
      );
      CREATE INDEX ${t('idx_events_due')} ON ${t('events')}(available_at, created_at);
      CREATE INDEX ${t('idx_events_doc')} ON ${t('events')}(collection, doc_id);
      CREATE TABLE ${t('dead_letters')} (
        id TEXT PRIMARY KEY, record JSONB NOT NULL, failed_at TIMESTAMPTZ NOT NULL
      );

      CREATE FUNCTION ${t('unlink_translation')}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE ${t('documents')}
          SET doc = doc - 'translationOf', doc_text = (doc - 'translationOf')::text,
              translation_collection = NULL, translation_of = NULL
          WHERE translation_collection = OLD.collection AND translation_of = OLD.id
            AND id <> OLD.id;
        RETURN OLD;
      END;
      $$;
      CREATE TRIGGER unlink_translation BEFORE DELETE ON ${t('documents')}
        FOR EACH ROW EXECUTE FUNCTION ${t('unlink_translation')}();

      CREATE FUNCTION ${t('attach_pending')}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE ${t('pending')} SET document_id = NEW.id
          WHERE collection = NEW.collection AND doc_id = NEW.id AND document_id IS NULL;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER attach_pending AFTER INSERT ON ${t('documents')}
        FOR EACH ROW EXECUTE FUNCTION ${t('attach_pending')}();
    `)
    },
    async down({ client, table: t }) {
      // The extension is shared with the host application, so leave it installed.
      for (const name of [
        'dead_letters',
        'events',
        'api_keys',
        'media',
        'audit',
        'revisions',
        'pending',
        'documents',
        'meta',
      ]) {
        await client.query(`DROP TABLE ${t(name)}`)
      }
      await client.query(
        `DROP FUNCTION ${t('unlink_translation')}(); DROP FUNCTION ${t('attach_pending')}()`,
      )
    },
  },
  {
    version: 2,
    name: 'async event engine: outbox, dead letters, and cron schedules',
    async up({ client, table: t }) {
      // The engine's durable event system (`@tanstack/cms-core` dispatcher).
      // These are independent of the lifecycle `events` table above: rows are
      // standalone facts (no document FK), claimed with FOR UPDATE SKIP LOCKED,
      // retried with backoff, and dead-lettered.
      await client.query(`
      CREATE TABLE ${t('event_outbox')} (
        id TEXT PRIMARY KEY,
        seq BIGSERIAL,
        type TEXT NOT NULL,
        collection TEXT,
        doc_id TEXT,
        actor TEXT NOT NULL,
        occurred_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ,
        causation_id TEXT,
        causation_depth INTEGER NOT NULL DEFAULT 0,
        claimed_at TIMESTAMPTZ
      );
      CREATE INDEX ${t('idx_event_outbox_claim')} ON ${t('event_outbox')}(status, next_attempt_at);
      CREATE TABLE ${t('event_dead_letters')} (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, collection TEXT, doc_id TEXT,
        actor TEXT NOT NULL, occurred_at TIMESTAMPTZ NOT NULL, data JSONB NOT NULL,
        attempts INTEGER NOT NULL, causation_id TEXT, error TEXT NOT NULL,
        failed_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX ${t('idx_event_dead_letters_failed')} ON ${t('event_dead_letters')}(failed_at DESC);
      CREATE TABLE ${t('event_schedules')} (
        id TEXT PRIMARY KEY, handler_id TEXT NOT NULL, cron TEXT NOT NULL,
        next_run_at TIMESTAMPTZ NOT NULL, payload JSONB
      );
      CREATE INDEX ${t('idx_event_schedules_due')} ON ${t('event_schedules')}(next_run_at);
    `)
    },
    async down({ client, table: t }) {
      for (const name of [
        'event_schedules',
        'event_dead_letters',
        'event_outbox',
      ]) {
        await client.query(`DROP TABLE ${t(name)}`)
      }
    },
  },
  {
    version: 3,
    name: 'user->role mappings and DB-auth users',
    async up({ client, table: t }) {
      await client.query(`
      CREATE TABLE ${t('user_roles')} (
        id TEXT PRIMARY KEY, user_id TEXT, email TEXT,
        record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL
      );
      CREATE UNIQUE INDEX ${t('idx_user_roles_user_id')} ON ${t('user_roles')}(user_id) WHERE user_id IS NOT NULL;
      CREATE UNIQUE INDEX ${t('idx_user_roles_email')} ON ${t('user_roles')}(email) WHERE email IS NOT NULL;
      CREATE TABLE ${t('auth_users')} (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
        invite_token_hash TEXT, record JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX ${t('idx_auth_users_invite')} ON ${t('auth_users')}(invite_token_hash) WHERE invite_token_hash IS NOT NULL;
    `)
    },
    async down({ client, table: t }) {
      for (const name of ['auth_users', 'user_roles']) {
        await client.query(`DROP TABLE ${t(name)}`)
      }
    },
  },
  {
    version: 4,
    name: 'generalize audit entries beyond review decisions',
    async up({ client, table: t }) {
      // Non-document admin actions (API-key create/revoke, settings changes)
      // are now audited too; they carry no collection/doc_id. The full record
      // already lives in the JSONB `record` column, so only relax the NOT NULL
      // constraints on the extracted lookup columns.
      await client.query(`
        ALTER TABLE ${t('audit')} ALTER COLUMN collection DROP NOT NULL;
        ALTER TABLE ${t('audit')} ALTER COLUMN doc_id DROP NOT NULL;
      `)
    },
    async down({ client, table: t }) {
      await client.query(`
        ALTER TABLE ${t('audit')} ALTER COLUMN collection SET NOT NULL;
        ALTER TABLE ${t('audit')} ALTER COLUMN doc_id SET NOT NULL;
      `)
    },
  },
  {
    version: 5,
    name: 'soft delete (trash): deleted_at column',
    async up({ client, table: t }) {
      // Written on each put like publish_at: a text->timestamptz cast depends
      // on the session time zone, so it cannot back a generated column.
      await client.query(`
        ALTER TABLE ${t('documents')} ADD COLUMN deleted_at TIMESTAMPTZ;
        UPDATE ${t('documents')}
          SET deleted_at = (index_data->>'deletedAt')::timestamptz
          WHERE index_data->>'deletedAt' IS NOT NULL;
        CREATE INDEX ${t('idx_deleted_at')}
          ON ${t('documents')}(collection, deleted_at);
      `)
    },
    async down({ client, table: t }) {
      await client.query(
        `DROP INDEX ${t('idx_deleted_at')}; ALTER TABLE ${t('documents')} DROP COLUMN deleted_at`,
      )
    },
  },
  {
    version: 6,
    name: 'editorial comments + assignee index',
    async up({ client, table: t }) {
      await client.query(`
      CREATE TABLE ${t('comments')} (
        id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        parent_id TEXT,
        resolved BOOLEAN NOT NULL DEFAULT false,
        record JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
      );
      CREATE INDEX ${t('idx_comments_doc')} ON ${t('comments')}(collection, doc_id, created_at);
      CREATE INDEX ${t('idx_comments_parent')} ON ${t('comments')}(parent_id);
      CREATE INDEX ${t('idx_documents_assignee')}
        ON ${t('documents')}((doc->>'_assignee'));
    `)
    },
    async down({ client, table: t }) {
      await client.query(`DROP INDEX ${t('idx_documents_assignee')}`)
      await client.query(`DROP TABLE ${t('comments')}`)
    },
  },
  {
    version: 7,
    name: 'assets as documents: migrate media rows into the asset collection',
    async up({ client, table: t }) {
      // Back-fill each legacy `media` row (`record` JSONB == MediaRecord) as a
      // first-class `asset` document. Bytes untouched; `media` kept for
      // dual-read. Migrated assets are published (approved) at revision 1.
      // Idempotent: only rows without an existing asset document are inserted.
      await client.query(`
        INSERT INTO ${t('documents')} (collection, id, doc, doc_text, index_data, updated_at)
        SELECT
          'asset',
          m.id,
          doc.v,
          doc.v::text,
          jsonb_build_object(
            'published', true,
            'locale', 'en',
            'title', m.record->>'filename'
          ),
          COALESCE((m.record->>'createdAt')::timestamptz, m.created_at)
        FROM ${t('media')} m
        CROSS JOIN LATERAL (
          SELECT (
            jsonb_strip_nulls(
              jsonb_build_object(
                'kind', COALESCE(m.record->>'kind', 'image'),
                'blobKey', m.record->>'key',
                'filename', m.record->>'filename',
                'mime', m.record->>'mime',
                'sizeBytes', (m.record->>'sizeBytes')::bigint,
                'alt', m.record->'alt',
                'caption', m.record->'caption',
                'credit', m.record->'credit',
                'description', m.record->'description',
                'width', m.record->'width',
                'height', m.record->'height',
                'tags', m.record->'tags'
              )
            )
            || jsonb_build_object('published', true, '_revision', 1,
                                  '_contentVersion', 0,
                                  '_updatedAt', COALESCE(m.record->>'createdAt', m.created_at::text))
          ) AS v
        ) doc
        WHERE NOT EXISTS (
          SELECT 1 FROM ${t('documents')} d
          WHERE d.collection = 'asset' AND d.id = m.id
        );

        INSERT INTO ${t('revisions')} (id, collection, doc_id, revision, record, created_at)
        SELECT
          'mig-asset-' || d.id, 'asset', d.id, 1,
          jsonb_build_object('id', 'mig-asset-' || d.id, 'collection', 'asset',
                             'docId', d.id, 'revision', 1, 'doc', d.doc,
                             'actor', 'migration',
                             'summary', 'Migrated from media table',
                             'createdAt', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
          now()
        FROM ${t('documents')} d
        WHERE d.collection = 'asset'
          AND NOT EXISTS (
            SELECT 1 FROM ${t('revisions')} r
            WHERE r.collection = 'asset' AND r.doc_id = d.id
          );
      `)
    },
    async down({ client, table: t }) {
      await client.query(`
        DELETE FROM ${t('revisions')} WHERE collection = 'asset' AND id LIKE 'mig-asset-%';
        DELETE FROM ${t('documents')} WHERE collection = 'asset';
      `)
    },
  },
  {
    version: 8,
    name: 'document state: workflow state and schedule on change sets, transitions on audit',
    async up({ client, table: t }) {
      // The full records stay in `record`; these columns are the lookups
      // (stranded change sets, the change-set publish sweep, an audit trail
      // per change set). publish_at is written on each put, like documents.
      await client.query(`
        ALTER TABLE ${t('pending')}
          ADD COLUMN workflow_strategy TEXT,
          ADD COLUMN workflow_state JSONB,
          ADD COLUMN publish_at TIMESTAMPTZ;
        UPDATE ${t('pending')} SET
          workflow_strategy = record->'workflow'->>'strategy',
          workflow_state = record->'workflow'->'state',
          publish_at = (record->>'publishAt')::timestamptz
          WHERE record ? 'workflow' OR record ? 'publishAt';
        CREATE INDEX ${t('idx_pending_publish_at')}
          ON ${t('pending')}(publish_at) WHERE publish_at IS NOT NULL;
        ALTER TABLE ${t('audit')} ADD COLUMN change_set TEXT;
        UPDATE ${t('audit')} SET change_set = record->>'changeSet'
          WHERE record ? 'changeSet';
        CREATE INDEX ${t('idx_audit_change_set')}
          ON ${t('audit')}(change_set) WHERE change_set IS NOT NULL;
      `)
    },
    async down({ client, table: t }) {
      await client.query(`
        DROP INDEX ${t('idx_audit_change_set')};
        ALTER TABLE ${t('audit')} DROP COLUMN change_set;
        DROP INDEX ${t('idx_pending_publish_at')};
        ALTER TABLE ${t('pending')}
          DROP COLUMN publish_at,
          DROP COLUMN workflow_state,
          DROP COLUMN workflow_strategy;
      `)
    },
  },
  {
    // Version 8 is 4b's change-set state (#29); this one is numbered after it.
    version: 9,
    name: 'locators: one per collection, locale and locator',
    async up({ client, table: t }) {
      // Empty on purpose: the engine fills it on first use
      // (`ensureLocatorIndex`), with each collection's locatorStrategy.
      await client.query(`
        CREATE TABLE ${t('locators')} (
          collection TEXT NOT NULL,
          locale TEXT NOT NULL,
          locator TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          CONSTRAINT ${t('locators_unique')} PRIMARY KEY (collection, locale, locator),
          FOREIGN KEY (collection, doc_id) REFERENCES ${t('documents')}(collection, id) ON DELETE CASCADE
        );
        CREATE INDEX ${t('idx_locators_doc')} ON ${t('locators')}(collection, doc_id);
      `)
    },
    async down({ client, table: t }) {
      await client.query(`DROP TABLE ${t('locators')}`)
    },
  },
  {
    version: 10,
    name: 'released publishing: pending-release columns and releases table',
    async up({ client, table: t }) {
      // Pending-release state is written only by `setPendingRelease` (never by
      // `putDocument`), so a content write cannot clobber it. Real columns, not
      // generated from index_data, and kept out of index_data on read.
      await client.query(`
        ALTER TABLE ${t('documents')}
          ADD COLUMN pending_release_revision INTEGER,
          ADD COLUMN pending_release_unpublish BOOLEAN NOT NULL DEFAULT FALSE;
        CREATE INDEX ${t('idx_pending_release')} ON ${t('documents')}(collection, id)
          WHERE pending_release_revision IS NOT NULL OR pending_release_unpublish = TRUE;
        CREATE TABLE ${t('releases')} (
          id TEXT PRIMARY KEY,
          record JSONB NOT NULL,
          status TEXT GENERATED ALWAYS AS (record->>'status') STORED NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
        );
        CREATE INDEX ${t('idx_releases_status')} ON ${t('releases')}(status);
      `)
    },
    async down({ client, table: t }) {
      await client.query(`
        DROP TABLE ${t('releases')};
        DROP INDEX ${t('idx_pending_release')};
        ALTER TABLE ${t('documents')}
          DROP COLUMN pending_release_revision,
          DROP COLUMN pending_release_unpublish;
      `)
    },
  },
]

export const LATEST_POSTGRES_SCHEMA_VERSION =
  POSTGRES_MIGRATIONS.at(-1)?.version ?? 0

export function tableNames(prefix: string): (name: string) => string {
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(prefix)) {
    throw new Error(
      'Postgres table prefix must start with a lowercase letter and contain at most 32 lowercase letters, digits, or underscores.',
    )
  }
  return (name) => identifier(prefix + name)
}

/** All version checks and DDL run while holding one session lock on one direct client. */
export async function runPostgresMigrations(
  client: PgClientLike,
  prefix: string,
  target = LATEST_POSTGRES_SCHEMA_VERSION,
  lockTimeoutMs = 10_000,
): Promise<Array<number>> {
  if (
    !Number.isInteger(target) ||
    target < 0 ||
    target > LATEST_POSTGRES_SCHEMA_VERSION
  ) {
    throw new Error(`Invalid Postgres migration target: ${target}`)
  }
  const t = tableNames(prefix)
  const lockParams = [prefix + 'migrations']
  const deadline = Date.now() + lockTimeoutMs
  let locked = false
  try {
    while (!locked) {
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext(current_database()), hashtext($1)) AS locked',
        lockParams,
      )
      locked = result.rows[0]?.locked ?? false
      if (!locked) {
        if (Date.now() >= deadline)
          throw new Error(
            'Timed out waiting for the CMS Postgres migration lock. Check other migrators and use a direct connection or PgBouncer session pooling.',
          )
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    await client.query('BEGIN')
    try {
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${t('schema_migrations')} (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
      )
      const versions = await client.query<{ version: number }>(
        `SELECT version FROM ${t('schema_migrations')} ORDER BY version`,
      )
      const current = versions.rows.at(-1)?.version ?? 0
      if (current > LATEST_POSTGRES_SCHEMA_VERSION)
        throw new Error(
          'The CMS Postgres schema is newer than this adapter. Upgrade the adapter before migrating.',
        )
      const changed: Array<number> = []
      const migrations =
        current > target
          ? [...POSTGRES_MIGRATIONS].reverse()
          : POSTGRES_MIGRATIONS
      for (const migration of migrations) {
        if (
          current > target &&
          migration.version > target &&
          migration.version <= current
        ) {
          await migration.down({ client, table: t })
          await client.query(
            `DELETE FROM ${t('schema_migrations')} WHERE version = $1`,
            [migration.version],
          )
          changed.push(migration.version)
        } else if (
          current <= target &&
          migration.version > current &&
          migration.version <= target
        ) {
          await migration.up({ client, table: t })
          await client.query(
            `INSERT INTO ${t('schema_migrations')}(version, name) VALUES ($1, $2)`,
            [migration.version, migration.name],
          )
          changed.push(migration.version)
        }
      }
      await client.query('COMMIT')
      return changed
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } finally {
    if (locked)
      await client.query(
        'SELECT pg_advisory_unlock(hashtext(current_database()), hashtext($1))',
        lockParams,
      )
  }
}
