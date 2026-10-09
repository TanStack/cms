import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cmsVirtualRoutes } from '../src/virtual-routes'
import { route } from '@tanstack/virtual-file-routes'
import type { VirtualRouteNode } from '@tanstack/virtual-file-routes'

const dirs: Array<string> = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tmp() {
  const d = mkdtempSync(path.join(tmpdir(), 'cms-routes-'))
  dirs.push(d)
  return d
}

function paths(children: Array<VirtualRouteNode> | undefined) {
  return (children ?? []).map((c) =>
    c.type === 'route' ? c.path : c.type === 'index' ? '/' : c.type,
  )
}

function fileOf(children: Array<VirtualRouteNode> | undefined, p: string) {
  const node = (children ?? []).find((c) => c.type === 'route' && c.path === p)
  return node && 'file' in node ? node.file : undefined
}

describe('cmsVirtualRoutes', () => {
  it('mounts every group by default', () => {
    const root = cmsVirtualRoutes({ routesDirectory: tmp() })
    expect(paths(root.children)).toEqual([
      '/',
      '/p/$id',
      '/post/$id',
      '/sitemap.xml',
      '/robots.txt',
      '/$',
      '/content',
      '/edit/$collection/$id',
      '/agent',
      '/review',
      '/settings',
      '/api/cms',
      '/api/cms/v1/$',
      '/api/mcp',
      '/api/media',
      '/api/media/$name',
    ])
  })

  it('drops or replaces individual routes', () => {
    const routesDirectory = tmp()
    const root = cmsVirtualRoutes({
      routesDirectory,
      include: { api: false },
      routes: { notFound: false, page: './my-page.tsx', settings: false },
    })
    const p = paths(root.children)
    expect(p).not.toContain('/$')
    expect(p).not.toContain('/settings')
    expect(p).not.toContain('/api/cms')
    expect(fileOf(root.children, '/p/$id')).toBe('./my-page.tsx')
  })

  it('attaches plugin routes before the app children', () => {
    const root = cmsVirtualRoutes({
      routesDirectory: tmp(),
      plugins: [
        { name: 'analytics', routes: [route('/analytics', 'analytics.tsx')] },
        { name: 'empty' },
      ],
      children: [route('/pricing', 'pricing.tsx')],
    })
    const p = paths(root.children)
    expect(fileOf(root.children, '/analytics')).toBe('analytics.tsx')
    expect(p.indexOf('/analytics')).toBeLessThan(p.indexOf('/pricing'))
  })

  it('prefixes admin routes and generates their files', () => {
    const routesDirectory = tmp()
    const generatedDirectory = tmp()
    const root = cmsVirtualRoutes({
      routesDirectory,
      generatedDirectory,
      adminBasePath: 'admin/',
    })
    const p = paths(root.children)
    expect(p).toContain('/admin/content')
    expect(p).toContain('/admin/edit/$collection/$id')
    expect(p).toContain('/post/$id')
    expect(p).toContain('/api/cms/v1/$')
    expect(p).not.toContain('/content')

    const file = fileOf(root.children, '/admin/content')
    expect(file).toBeDefined()
    const generated = path.resolve(routesDirectory, file ?? '')
    expect(generated.startsWith(generatedDirectory)).toBe(true)
    const source = readFileSync(generated, 'utf8')
    expect(source).toContain("createFileRoute('/admin/content')")
    expect(source).not.toMatch(/from '\.\.?\//)
    expect(source).toMatch(/from '\/.*\/components\/admin-shell'/)
  })
})
