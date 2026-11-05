/**
 * data-ecommerce: the "enterprise" rung. Product data is scattered across
 * four sources — a PIM, a pricing service, an inventory service (all three
 * mocked here as server functions standing in for real microservices),
 * and the CMS itself holding localized marketing copy. A single
 * parameterized live query congeals them into one coherent product model
 * keyed by (locale, region).
 */
import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { SeedStore } from '@tanstack/cms-core'

const collections = [
  defineCollection({
    name: 'productCopy',
    label: 'Product copy',
    titleField: 'title',
    summaryField: 'description',
    fields: [
      { name: 'productId', label: 'Product ID', type: 'text' },
      {
        name: 'locale',
        label: 'Locale',
        type: 'select',
        options: ['en', 'fr', 'de'],
      },
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
  }),
]

const copy = (
  productId: string,
  locale: string,
  title: string,
  description: string,
) => ({ productId, locale, title, description })

const seed: SeedStore = {
  documents: {
    productCopy: {
      'acme-anvil-en': copy(
        'acme-anvil',
        'en',
        'Acme Anvil',
        'A heavy, dependable anvil for all your cartoon-physics needs.',
      ),
      'acme-anvil-fr': copy(
        'acme-anvil',
        'fr',
        'Enclume Acme',
        'Une enclume lourde et fiable pour tous vos besoins de physique cartoonesque.',
      ),
      'acme-anvil-de': copy(
        'acme-anvil',
        'de',
        'Acme Amboss',
        'Ein schwerer, zuverlässiger Amboss für alle Cartoon-Physik-Bedürfnisse.',
      ),
      'rocket-skates-en': copy(
        'rocket-skates',
        'en',
        'Rocket Skates',
        'Strap-on rockets for your skates. What could go wrong?',
      ),
      'rocket-skates-fr': copy(
        'rocket-skates',
        'fr',
        'Patins à fusée',
        'Des fusées à fixer sur vos patins. Qu\u2019est-ce qui pourrait mal tourner ?',
      ),
      'rocket-skates-de': copy(
        'rocket-skates',
        'de',
        'Raketen-Rollschuhe',
        'Raketen zum Anschnallen für Ihre Rollschuhe. Was könnte schiefgehen?',
      ),
      'invisible-paint-en': copy(
        'invisible-paint',
        'en',
        'Invisible Paint',
        'Now you see it. No wait — you don\u2019t.',
      ),
      'invisible-paint-fr': copy(
        'invisible-paint',
        'fr',
        'Peinture invisible',
        'Maintenant vous la voyez. Enfin — non.',
      ),
      'invisible-paint-de': copy(
        'invisible-paint',
        'de',
        'Unsichtbare Farbe',
        'Jetzt sehen Sie sie. Moment — doch nicht.',
      ),
    },
  },
}

export const cms = defineCms({
  collections,
  blockTypes: [],
  seed,
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
