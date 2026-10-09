/**
 * / — the catalog. Four scattered sources (PIM, pricing, inventory,
 * CMS-managed copy) congealed into one coherent product model by a
 * parameterized live query. Locale picks the text; region picks the
 * price and stock. Everything above this query only sees products.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { and, eq } from '@tanstack/db'
import { useState } from 'react'
import {
  pimCollection,
  pricesCollection,
  inventoryCollection,
  copyCollection,
} from '../collections'

export const Route = createFileRoute('/')({
  component: Catalog,
})

const LOCALES = ['en', 'fr', 'de'] as const
const REGIONS = ['US', 'EU', 'UK'] as const

function formatPrice(amount: number, currency: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(amount)
}

function Catalog() {
  const [locale, setLocale] = useState<string>('en')
  const [region, setRegion] = useState<string>('US')

  // The coherent product model: one row per product, with the localized
  // text and the regional price/stock selected by the parameters.
  // Locale/region are captured values — changing them re-runs the query.
  const { data: products, isLoading } = useLiveQuery({
    query: (q) =>
      q
        .from({ pim: pimCollection })
        .innerJoin({ price: pricesCollection }, ({ pim, price }) =>
          eq(pim.id, price.productId),
        )
        .innerJoin({ inv: inventoryCollection }, ({ pim, inv }) =>
          eq(pim.id, inv.productId),
        )
        .innerJoin({ copy: copyCollection }, ({ pim, copy }) =>
          eq(pim.id, copy.productId),
        )
        .where(({ price, inv, copy }) =>
          and(
            eq(price.region, region),
            eq(inv.region, region),
            eq(copy.locale, locale),
          ),
        )
        .select(({ pim, price, inv, copy }) => ({
          id: pim.id,
          sku: pim.sku,
          brand: pim.brand,
          title: copy.title,
          description: copy.description,
          price: price.amount,
          currency: price.currency,
          stock: inv.stock,
        })),
  })

  return (
    <div className="mx-auto max-w-3xl p-8 font-sans">
      <p className="text-xs uppercase tracking-widest text-neutral-500">
        data layer · enterprise ecommerce
      </p>
      <h1 className="text-2xl font-bold">Catalog — one coherent product</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Titles come from the CMS (<code>productCopy</code>, editable in{' '}
        <Link to="/content" className="underline">
          /content
        </Link>
        ), prices from the pricing service, stock from inventory, attributes
        from the PIM. The query below is the only place that knows.
      </p>

      <div className="mt-4 flex gap-4 text-sm">
        <label>
          Locale{' '}
          <select
            className="rounded border px-2 py-1"
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
          >
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Region{' '}
          <select
            className="rounded border px-2 py-1"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
          >
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>

      {isLoading ? (
        <p className="mt-6 text-neutral-500">Loading…</p>
      ) : (
        <ul className="mt-6 space-y-4">
          {products.map((p) => (
            <li key={String(p.id)} className="rounded border p-4">
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-semibold">{String(p.title)}</h2>
                <span className="text-lg font-bold">
                  {formatPrice(Number(p.price), String(p.currency))}
                </span>
              </div>
              <p className="mt-1 text-sm text-neutral-600">
                {String(p.description)}
              </p>
              <p className="mt-2 text-xs text-neutral-500">
                {String(p.brand)} · {String(p.sku)} ·{' '}
                {Number(p.stock) > 0 ? (
                  <span className="text-green-700">
                    {String(p.stock)} in stock ({region})
                  </span>
                ) : (
                  <span className="text-red-700">out of stock ({region})</span>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
