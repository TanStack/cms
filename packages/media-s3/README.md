# @tanstack/cms-media-s3

S3-compatible media storage for TanStack CMS: AWS S3, Cloudflare R2, MinIO,
Backblaze B2, and Tigris. Requests are signed with SigV4 via
[`aws4fetch`](https://github.com/mhart/aws4fetch). There's no AWS SDK; it needs only
`fetch` and Web Crypto, so it should run on Workers, Bun, and Deno as well as
Node. CI tests it on Node.

```bash
pnpm add @tanstack/cms-media-s3
```

```ts
import { defineCms } from '@tanstack/cms-core'
import { createS3Media } from '@tanstack/cms-media-s3'

defineCms({
  collections,
  blockTypes,
  media: createS3Media({
    bucket: 'cms-media',
    endpoint: 'https://<account-id>.r2.cloudflarestorage.com', // omit for AWS S3
    prefix: 'uploads/',
    publicUrl: 'https://media.example.com', // optional CDN / public bucket
  }),
})
```

| Option                                             | Default                                                   |
| -------------------------------------------------- | --------------------------------------------------------- |
| `accessKeyId` / `secretAccessKey` / `sessionToken` | `S3_*`, then `AWS_*` env vars (read lazily on the server) |
| `region`                                           | `S3_REGION`, then `AWS_REGION`, then `auto`               |
| `forcePathStyle`                                   | `true` when `endpoint` is set                             |
| `publicUrl`                                        | none: bytes are proxied through `/api/media/<id>`         |

Without `publicUrl`, the app serves the bytes itself. That keeps the bucket
private and enables on-the-fly transforms. With `publicUrl`, untransformed
requests redirect to the CDN.

## License

MIT
