import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '../../..')

describe('Seam S6 — Rendering is three things (themed public, bespoke app shell, generated views)', () => {
  it('keeps themed public (#4), bespoke app shell (#10), and generated views (#12) component models strictly separate', () => {
    const themedSource = readFileSync(
      resolve(repoRoot, 'starters/themed-smb-site/src/theme.tsx'),
      'utf8',
    )
    const bespokeSource = readFileSync(
      resolve(repoRoot, 'starters/contact-cards/src/views.tsx'),
      'utf8',
    )
    const generatedSource = readFileSync(
      resolve(repoRoot, 'starters/runtime-tables/src/generated-views.tsx'),
      'utf8',
    )

    // #4 themed public uses `@tanstack/cms-ui-react/site`, never bespoke or generated components
    expect(themedSource).toContain('@tanstack/cms-ui-react/site')
    expect(themedSource).not.toContain('contact-cards')
    expect(themedSource).not.toContain('runtime-tables')

    // #10 bespoke app shell uses `@tanstack/cms-ui-react/primitives`, never public site theme components
    expect(bespokeSource).toContain('@tanstack/cms-ui-react/primitives')
    expect(bespokeSource).not.toContain('@tanstack/cms-ui-react/site')
    expect(bespokeSource).not.toContain('runtime-tables')

    // #12 generated views use `@tanstack/cms-ui-react/primitives`, never public site theme or bespoke components
    expect(generatedSource).toContain('@tanstack/cms-ui-react/primitives')
    expect(generatedSource).not.toContain('@tanstack/cms-ui-react/site')
    expect(generatedSource).not.toContain('contact-cards')
  })
})
