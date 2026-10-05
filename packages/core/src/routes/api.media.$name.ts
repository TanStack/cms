import { createFileRoute } from '@tanstack/react-router'
import { readImage } from '../server/media'

export const Route = createFileRoute('/api/media/$name')({
  server: {
    handlers: {
      GET: ({ params }: { params: { name: string } }) => {
        const file = readImage(params.name)
        if (!file) return new Response('Not found', { status: 404 })
        return new Response(new Uint8Array(file.bytes), {
          headers: {
            'Content-Type': file.mime,
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        })
      },
    },
  },
})
