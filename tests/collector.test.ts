import { afterAll, beforeAll, expect, test } from 'vitest'
import { createCollector } from '../services/collector/app.ts'
import { origin, sandbox, site, workspace } from '../tools/sandbox.ts'

let env: Awaited<ReturnType<typeof sandbox>>
beforeAll(async () => { env = await sandbox() }, 30000)
afterAll(async () => { await env?.db.close() })

const path = (id = site) => '/v1/sites/' + id + '/events'
const view = () => ({ id: crypto.randomUUID(), type: 'page_view' })
const post = (events: unknown[], id = site, source = origin) =>
  env.app.request(path(id), {
    method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
  })

test('preflight restringe a origem exata', async () => {
  for (const source of [origin, origin + '.example', 'null']) {
    const res = await env.app.request(path(), { method: 'OPTIONS', headers: { Origin: source } })
    expect(res.status).toBe(source === origin ? 204 : 403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(source === origin ? source : null)
  }
})

test('deduplica no lote e no reenvio sem misturar sites', async () => {
  const item = view()
  const other = crypto.randomUUID()
  await env.db.query('INSERT INTO analytics.sites(id,enabled,workspace_id) VALUES ($1, true, $2)', [other, workspace])
  await env.db.query('INSERT INTO analytics.origins VALUES ($1, $2)', [other, origin])
  expect(await (await post([item, item])).json()).toEqual({ inserted: 1, duplicates: 1 })
  expect(await (await post([item])).json()).toEqual({ inserted: 0, duplicates: 1 })
  expect(await (await post([item], other)).json()).toEqual({ inserted: 1, duplicates: 0 })
  await env.db.query('UPDATE analytics.sites SET enabled = false WHERE id = $1', [other])
  expect((await post([view()], other)).status).toBe(403)
})

test('persiste somente dimensões permitidas', async () => {
  const items = [
    { ...view(), type: 'section_view', section: 'pricing' },
    { ...view(), type: 'contact_clicked', channel: 'whatsapp' },
  ]
  expect((await post(items)).status).toBe(200)
  const result = await env.db.query('SELECT dimension FROM analytics.events WHERE id IN ($1,$2) ORDER BY dimension',
    items.map(e => e.id))
  expect(result.rows).toEqual([{ dimension: 'pricing' }, { dimension: 'whatsapp' }])
})

test('bloqueia origem e site desconhecidos', async () => {
  expect((await post([view()], site, 'https://invalid.example')).status).toBe(403)
  expect((await post([view()], crypto.randomUUID())).status).toBe(403)
})

test('recusa o lote inteiro se houver campos ou valores não autorizados', async () => {
  const item = view()
  for (const bad of [{ ...view(), url: '/?key=example' }, { ...view(), type: 'contact_clicked', channel: 'livre' },
    { ...view(), type: 'unknown' }, { ...view(), id: 'invalid' }]) {
    expect((await post([item, bad])).status).toBe(400)
  }
  expect(await (await post([item])).json()).toEqual({ inserted: 1, duplicates: 0 })
})

test('impõe limites em quantidade e bytes', async () => {
  expect((await post([])).status).toBe(400)
  expect((await post(Array.from({ length: 20 }, view))).status).toBe(200)
  expect((await post(Array.from({ length: 21 }, view))).status).toBe(400)
  expect((await post(['a'.repeat(16384)])).status).toBe(413)
})

test('recusa conteúdo não JSON e entrada malformada', async () => {
  for (const mime of ['text/plain', 'application/json']) {
    const res = await env.app.request(path(), { method: 'POST', headers: { Origin: origin, 'Content-Type': mime }, body: '{' })
    expect(res.status).toBe(mime === 'text/plain' ? 415 : 400)
  }
})

test('não confirma gravação nem expõe erro de banco indisponível', async () => {
  const app = createCollector(async () => { throw new Error('sensitive') })
  const res = await app.request(path(), { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [view()] }) })
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: 'unavailable' })
})

test('o limite por site responde 429 e permite coleta na janela seguinte', async () => {
  const key = crypto.randomUUID()
  await env.db.query(`INSERT INTO analytics.sites(id,enabled,workspace_id,batches_per_minute)
    VALUES ($1,true,$2,1)`, [key, workspace])
  await env.db.query('INSERT INTO analytics.origins VALUES ($1,$2)', [key, origin])
  expect((await post([view()], key)).status).toBe(200)
  await env.db.query("UPDATE analytics.ingest_budget SET minute_start = now() + interval '2 minutes' WHERE site_id=$1", [key])
  const response = await post([view()], key)
  expect(response.status).toBe(429)
  expect(response.headers.get('Retry-After')).toBe('60')
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
  expect((await post([view()])).status).toBe(200)
  await env.db.query("UPDATE analytics.ingest_budget SET minute_start = now() - interval '2 minutes' WHERE site_id=$1", [key])
  expect((await post([view()], key)).status).toBe(200)
})

test('permite evento personalizado somente quando cadastrado para o site', async () => {
  const event = { ...view(), type: 'custom', name: 'trial_started' }
  const response = await post([event, { ...event, id: crypto.randomUUID(), name: 'uncatalogued' }])
  expect(response.status).toBe(400)
  expect(await (await post([event])).json()).toEqual({ inserted: 1, duplicates: 0 })
})

test('recusa lotes antigos de coordenadas', async () => {
  const response = await env.app.request(path(), {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events: [], heat: { id: crypto.randomUUID(), page: 'inicio', section: 'pricing',
      layout: 1, device: 'desktop', cells: [{ x: 1, y: 2, count: 1 }] } }),
  })
  expect(response.status).toBe(400)
})
