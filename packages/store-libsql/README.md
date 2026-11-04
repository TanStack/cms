# @tanstack/cms-store-libsql

[libSQL](https://github.com/tursodatabase/libsql) / [Turso](https://turso.tech)
storage for TanStack CMS. It works with a local file, an embedded replica, or a
remote database.

```bash
pnpm add @tanstack/cms-store-libsql @libsql/client
```

```ts
import { defineCms } from '@tanstack/cms-core'
import { createLibsqlStorage } from '@tanstack/cms-store-libsql'

defineCms({
  collections,
  blockTypes,
  storage: createLibsqlStorage({
    url: process.env.TURSO_DATABASE_URL!, // libsql://… | https://… | file:cms.db
    authToken: process.env.TURSO_AUTH_TOKEN,
  }),
})
```

Options:

- `url` and `authToken` connect to the database.
- `syncUrl` and `syncInterval` enable an embedded replica: a local file that syncs from Turso.
- `config` takes extra `createClient` options.
- `client` lets you bring your own `@libsql/client` instance. The adapter won't close it.

The adapter shares core's SQL schema and migrations, so it is
behavior-identical to the built-in `sqliteStorage()`. It passes the same
`runStorageConformance()` suite (`pnpm test:lib`). To also run the suite
against a real Turso database, set `TURSO_TEST_URL` and `TURSO_TEST_TOKEN`.

## License

MIT
