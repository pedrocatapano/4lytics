import {addressVault} from '../address.ts'
import { collectorOrigin } from '../../packages/contracts/installation.ts'
import { Hono } from 'hono'
import { Client } from 'pg'
import type { Hyperdrive } from '@cloudflare/workers-types'
import { adminApi, type Transaction } from './api.ts'
import { supabaseAuth } from './auth.ts'

// O build remoto não importa o simulador de sessões nem as fixtures locais.
type Env = {
  ADMIN_DB: Hyperdrive
  ACCESS_KEY?: string
  COLLECTOR?: { fetch: (request: Request) => Promise<Response> }
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  PUBLIC_COLLECTOR_ORIGIN?: string
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
}
let cached: { url: string; verify: ReturnType<typeof supabaseAuth> } | undefined
export default {
  async fetch(request: Request, env: Env) {
    const path = new URL(request.url).pathname
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request)
    if (!env.ADMIN_DB || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))
      return new Response(null, { status: 503 })
    if (cached?.url !== env.SUPABASE_URL) {
      cached = { url: env.SUPABASE_URL, verify: supabaseAuth(env.SUPABASE_URL) }
    }
    if (path === '/api/config')
      return Response.json(
        {
          mode: 'supabase',
          url: cached.url,
          key: env.SUPABASE_PUBLISHABLE_KEY,
          collector: collectorOrigin(env.PUBLIC_COLLECTOR_ORIGIN),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )

    const tx: Transaction = async (run) => {
      const client = new Client({
        connectionString: env.ADMIN_DB.connectionString,
        connectionTimeoutMillis: 3000,
        query_timeout: 8000,
      })
      try {
        await client.connect()
        await client.query('BEGIN')
        const result = await run((text, args) => client.query(text, args))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        await client.end()
      }
    }
    const collector = env.COLLECTOR
    const api = adminApi(
      cached.verify,
      tx,
      collector
        ? (signal) =>
            collector.fetch(new Request('https://collector.internal/health', { signal, redirect: 'error' }))
        : undefined,
      env.ACCESS_KEY ? addressVault(env.ACCESS_KEY) : undefined,
    )
    // Prefixo comum às rotas locais e remotas.
    return new Hono().route('/api/v1', api).fetch(request)
  },
}
