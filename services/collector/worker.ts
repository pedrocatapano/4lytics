import { addressVault, edgeAddress } from '../address.ts'
import { Client } from 'pg'
import type { Hyperdrive } from '@cloudflare/workers-types'
import { createCollector } from './app.ts'
import { storage } from './storage.ts'

export default {
  fetch(request: Request, env: { DB?: Hyperdrive; ACCESS_KEY?: string }) {
    const store = storage(async (text, params) => {
      if (!env.DB) throw new Error('Missing DB binding')
      const client = new Client({
        connectionString: env.DB.connectionString,
        connectionTimeoutMillis: 3000,
        query_timeout: 5000,
      })
      try {
        await client.connect()
        return await client.query(text, params)
      } finally {
        await client.end()
      }
    })
    const capture = env.ACCESS_KEY
      ? { vault: addressVault(env.ACCESS_KEY), peer: () => edgeAddress(request) }
      : undefined
    return createCollector(store, capture).fetch(request)
  },
}
