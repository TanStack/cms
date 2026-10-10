import { createServer } from 'node:http'

/** Local contract provider; no LLM/network credentials are used in browser tests. */
export default async function setup() {
  let calls = 0
  const server = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json')
    if (request.method === 'GET') {
      response.end(JSON.stringify({ calls }))
      return
    }
    let body = ''
    for await (const chunk of request) body += String(chunk)
    const input = JSON.parse(body) as { text: string }
    calls++
    response.end(
      JSON.stringify(
        input.text.includes('unknown')
          ? { field: 'secret', eq: 'x' }
          : {
              and: [
                { field: 'notes', text: 'warm' },
                { field: 'thickness_mm', range: { max: 1 } },
              ],
            },
      ),
    )
  })
  await new Promise<void>((resolve) =>
    server.listen(3024, '127.0.0.1', resolve),
  )
  return async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}
