import assert from 'node:assert/strict'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { origin, sandbox, site } from './sandbox.ts'

const { app, db } = await sandbox()
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
try {
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const health = await fetch(base + '/health')
  assert.deepEqual(await health.json(), { status: 'alive' })
  const body = JSON.stringify({ events: [
    { type: 'page_view', id: crypto.randomUUID() },
    { type: 'section_view', section: 'pricing', id: crypto.randomUUID() },
    { type: 'contact_clicked', channel: 'email', id: crypto.randomUUID() },
  ] })
  for (const inserted of [3, 0]) {
    const response = await fetch(base + '/v1/sites/' + site + '/events', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body, signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { inserted, duplicates: 3 - inserted })
  }
  const count = await db.query<{ total: number }>('SELECT count(*)::int AS total FROM analytics.events')
  assert.equal(count.rows[0]?.total, 3)
  console.log('HTTP local OK. Três eventos sintéticos enviados duas vezes, três registros no banco.')
} finally {
  server.close()
  await db.close()
}
