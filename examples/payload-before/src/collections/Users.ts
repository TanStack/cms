import type { CollectionConfig } from 'payload'

// Auth-enabled collection backing the admin panel. (TanStack CMS delegates
// users to the app's identity provider, so this collection is not migrated; see
// the migration gap report.)
export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
  },
  auth: true,
  fields: [
    {
      name: 'name',
      type: 'text',
    },
  ],
}
