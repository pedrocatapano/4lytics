import assert from 'node:assert/strict'
import { addressVault } from '../services/address.ts'
import { createCollector } from '../services/collector/app.ts'
import { sandbox, site, origin } from './sandbox.ts'

// Descartável: sem URL de produção, credenciais ou conexões externas.
const { db, app } = await sandbox({
  vault: addressVault('ab'.repeat(32)),
  peer: () => ({ ip: '192.0.2.1' }),
})
function sample() {
  return {
    events: Array.from({ length: 15 }, (_, i) => i % 5 === 0
      ? { type: 'page_view', page: 'inicio', id: crypto.randomUUID() }
      : { type: 'section_view', section: 'pricing', page: 'inicio', id: crypto.randomUUID() }),
    visit: { id: crypto.randomUUID(), device: 'desktop', source: 'direct', views: 3,
      active: 60, depth: 75, contact: false, clicks: 2, ended: true },
  }
}
const send = (body: object, source = origin, handler = app) =>
  handler.request('/v1/sites/' + site + '/events', {
    method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
async function size() {
  return (await db.query<{ bytes: number }>(`
    SELECT sum(pg_total_relation_size(oid))::int AS bytes FROM pg_class
    WHERE relnamespace = 'analytics'::regnamespace AND relkind = 'r'`)).rows[0].bytes
}
try {
  await db.query("INSERT INTO analytics.catalog(site_id,kind,dimension) VALUES ($1,'page_view','inicio')", [site])
  assert.equal((await send({})).status, 400)
  assert.equal((await send(sample(), 'https://example.invalid')).status, 403)
  const down = createCollector(async () => { throw Error('offline') })
  assert.equal((await send(sample(), origin, down)).status, 503)
  // Evitar que a rajada atravesse a virada do minuto UTC.
  const remaining = 60000 - Date.now() % 60000
  if (remaining < 12000) await new Promise(resolve => setTimeout(resolve, remaining + 100))
  const times: number[] = []
  let ok = 0
  const start = performance.now()
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let i = 0; i < 30; i++) {
      const t = performance.now()
      const result = await send(sample())
      times.push(performance.now() - t)
      if (result.status === 200) ok++
      else {
        assert.equal(result.status, 429)
        assert.equal(result.headers.get('retry-after'), '60')
      }
    }
  }))
  console.log({ ok, throttled: times.length - ok, ms: Math.round(performance.now() - start),
    p95ms: Math.round(times.sort((a, b) => a - b)[Math.ceil(0.95 * times.length) - 1]) })
  assert.equal(ok, 120)
  await db.query("UPDATE analytics.ingest_budget SET minute_start = minute_start - interval '1 minute' WHERE site_id=$1", [site])
  assert.equal((await send({events: [{type: 'page_view', id: crypto.randomUUID()}]})).status, 200)
  await db.query('UPDATE analytics.sites SET batches_per_minute=10000 WHERE id=$1', [site])
  const before = await size()
  for (let i = 0; i < 500; i++) {
    const body = sample()
    assert.equal((await send(body)).status, 200)
    if (!i) assert.deepEqual(await (await send(body)).json(), { inserted: 0, duplicates: 15 })
  }
  const delta = await size() - before
  for (const [table, total] of [['events', 9301], ['visits', 620], ['access_records', 620]]) {
    const count = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM analytics.${table}`)).rows[0].n
    assert.equal(count, total)
  }
  console.log({ delta, bytesPerVisit: Math.ceil(delta / 500) })
} finally {
  await db.close()
}
