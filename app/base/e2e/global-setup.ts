/**
 * Warm the dev server's SSR routes before the suite runs. `vite dev` compiles
 * each route on first request, and the first navigation (`/` → `/setup`) under
 * CI load could exceed the test timeout, leaving the owner-setup form not yet
 * rendered. The webServer readiness check only hits `/api/cms/v1/health` (the
 * API), so the SSR routes stay cold. Here we poll health, then GET the routes
 * the suite starts on so their first real navigation is warm.
 */
const BASE = 'http://127.0.0.1:3035'
const WARM_ROUTES = ['/', '/setup', '/login']

async function waitForHealth(deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/cms/v1/health`)
      if (res.ok) return
    } catch {
      // server not up yet
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('e2e warm-up: server health never became ready')
}

export default async function globalSetup(): Promise<void> {
  await waitForHealth(Date.now() + 120_000)
  for (const route of WARM_ROUTES) {
    try {
      await fetch(`${BASE}${route}`, { redirect: 'manual' })
    } catch {
      // A warm-up miss is non-fatal; the test will still navigate.
    }
  }
}
