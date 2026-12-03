import { createServer } from 'node:http'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { cmsMcp } from '@tanstack/cms-api/mcp'
import { registerHeadlessCms } from './cms.config'

export function createHeadlessHandler(options: { dataDir?: string } = {}) {
  registerHeadlessCms(options)
  // Headless API: serve the Streamable HTTP MCP server at /api/mcp.
  return createCmsApiHandler({ mcp: cmsMcp })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const handler = createHeadlessHandler()
  const port = Number(process.env.PORT ?? 3031)
  const server = createServer(async (req, res) => {
    const url = `http://localhost:${port}${req.url ?? '/'}`
    const chunks: Array<Buffer> = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined
    const response = await handler(
      new Request(url, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined,
      }),
    )
    res.statusCode = response.status
    response.headers.forEach((v, k) => res.setHeader(k, v))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  server.listen(port, () => {
    console.log(`starter-headless-api listening on http://localhost:${port}`)
  })
}
