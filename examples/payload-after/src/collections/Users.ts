import type { CollectionConfig } from 'payload'

// Auth-enabled collection backing the admin panel. (The TanStack CMS POC has no
// auth, so this collection maps to "out of scope" in the migration gap report.)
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
