import { createFileRoute } from '@tanstack/react-router'
import { cmsMcp } from '../server/mcp'

const handle = ({ request }: { request: Request }) => cmsMcp.fetch(request)

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
    },
  },
})
