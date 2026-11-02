/**
 * / — the storefront. Products are read and written through a TanStack DB
 * live query over the CMS `product` collection (`../collections`), not
 * through the admin UI. Edit here, or in /admin — same SQLite underneath.
 */
import { Link, createFileRoute } from '@tanstack/react-router'
import { useLiveQuery } from '@tanstack/react-db'
import { useState } from 'react'
import { productsCollection } from '../collections'

export const Route = createFileRoute('/')({
  component: Storefront,
})

function Storefront() {
  const { data: products, isLoading } = useLiveQuery({
    query: (q) => q.from({ p: productsCollection }).orderBy(({ p }) => p.name),
  })
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')

  const addProduct = () => {
    const clean = name.trim()
    if (!clean) return
    productsCollection.insert({
      id: clean.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: clean,
      price: Number(price) || 0,
      stock: 0,
      published: true,
    })
    setName('')
    setPrice('')
  }

  return (
    <div className="mx-auto max-w-3xl p-8 font-sans">
      <p className="text-xs uppercase tracking-widest text-neutral-500">
        data layer · dynamic db
      </p>
      <h1 className="text-2xl font-bold">Products — live from SQLite</h1>
      <p className="mt-1 text-sm text-neutral-600">
        This table is a TanStack DB live query over the CMS <code>product</code>{' '}
        collection. Edits write through the CMS API (validation, revisions
        intact). Also editable in{' '}
        <Link to="/content" className="underline">
          /content
        </Link>
        .
      </p>

      {isLoading ? (
        <p className="mt-6 text-neutral-500">Loading…</p>
      ) : (
        <table className="mt-6 w-full text-left text-sm">
          <thead>
            <tr className="border-b text-neutral-500">
              <th className="py-2">Name</th>
              <th>Price</th>
              <th>Stock</th>
              <th>Published</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-b">
                <td className="py-2 font-medium">{p.name}</td>
                <td>${p.price.toFixed(2)}</td>
                <td>
                  <button
                    className="rounded border px-2"
                    onClick={() =>
                      productsCollection.update(p.id, (d) => {
                        d.stock = d.stock - 1
                      })
                    }
                  >
                    −
                  </button>
                  <span className="mx-2">{p.stock}</span>
                  <button
                    className="rounded border px-2"
                    onClick={() =>
                      productsCollection.update(p.id, (d) => {
                        d.stock = d.stock + 1
                      })
                    }
                  >
                    +
                  </button>
                </td>
                <td>{p.published ? 'yes' : 'no'}</td>
                <td>
                  <button
                    className="text-red-600 hover:underline"
                    onClick={() => productsCollection.delete(p.id)}
                  >
                    delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="mt-6 flex gap-2">
        <input
          className="rounded border px-2 py-1"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="w-24 rounded border px-2 py-1"
          placeholder="Price"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
        <button
          className="rounded bg-black px-3 py-1 text-white"
          onClick={addProduct}
        >
          Add product
        </button>
      </div>
    </div>
  )
}
