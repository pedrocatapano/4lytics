import { afterAll, beforeAll, expect, test } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { sandbox, site, origin, viewer } from '../tools/sandbox.ts'
let env: Awaited<ReturnType<typeof sandbox>>
beforeAll(async () => {
  env = await sandbox()
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const base = {
  id: crypto.randomUUID(),
  revision: 1,
  device: 'mobile',
  lcp: 1100,
  inp: null,
  cls: 0,
  fcp: 250,
  ttfb: 90,
  load: 1200,
  scripts: 0,
  rejections: 0,
  failures: 0,
  tasks: null,
  resources: 4,
  resourceMs: 450,
}
const send = (changes: object = {}, source = origin, events: unknown[] = []) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: source, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, technical: { ...base, ...changes } }),
  })
const read = (query = '', user = viewer) =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request('/sites/' + site + '/performance' + query)
test('só aceita contadores e medidas com origem autorizada e sem texto livre', async () => {
  for (const changes of [
    { url: 'x' },
    { stack: 'x' },
    { id: 'x' },
    { scripts: -1 },
    { revision: 0 },
    { resources: null },
    { inp: 1.5 },
    { device: 'tv' },
    { cls: 3600001 },
  ])
    expect((await send(changes)).status).toBe(400)
  expect((await send({}, origin, [{ type: 'page_view', id: crypto.randomUUID() }])).status).toBe(400)
  expect((await send({}, 'https://outro.example')).status).toBe(403)
  expect((await read('?days=90')).status).toBe(400)
  expect((await read('?device=bad')).status).toBe(400)
  expect((await read('', crypto.randomUUID())).status).toBe(404)
  expect(await (await read()).json()).toMatchObject({ total: { samples: 0, lcp: null }, daily: [] })
  await env.db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE analytics_collector')
    for (const changes of [
      { message: 'x' },
      { lcp: -1 },
      { failures: null },
      { revision: 0 },
      { resources: null },
    ]) {
      const r = await tx.query('SELECT analytics.observe($1,$2,$3) AS n', [
        site,
        origin,
        JSON.stringify({ ...base, ...changes }),
      ])
      expect(r.rows).toEqual([{ n: -1 }])
    }
  })
})
test('calcula p75 sobre documentos, preserva zeros e ignora revisões antigas', async () => {
  for (const changes of [
    {},
    { revision: 2, scripts: 3, inp: 120 },
    {},
    { id: crypto.randomUUID(), lcp: 2000, cls: null },
    { id: crypto.randomUUID(), lcp: 3000, tasks: 0 },
    { id: crypto.randomUUID(), device: 'desktop', lcp: 5000, rejections: 2, failures: 1 },
  ]) {
    expect((await send(changes)).status).toBe(200)
  }
  const report = await (await read()).json()
  expect(report).toMatchObject({
    total: {
      samples: 4,
      lcp: 3000,
      lcpN: 4,
      cls: 0,
      clsN: 3,
      inp: 120,
      inpN: 1,
      affected: 2,
      scripts: 3,
      rejections: 2,
      failures: 1,
      tasks: 0,
      taskSamples: 1,
      resources: 16,
      resourceMs: 1800,
    },
    daily: [{ samples: 4 }],
  })
  expect(JSON.stringify(report)).not.toContain(base.id)
  expect(await (await read('?device=desktop')).json()).toMatchObject({
    total: { samples: 1, inp: null, lcp: 5000 },
  })
  expect((await env.db.query('SELECT * FROM analytics.events')).rows).toEqual([])
})
test('limita leituras e remove amostras vencidas em lotes sem manter o ID', async () => {
  await env.db.exec(
    "UPDATE analytics.sites SET retention_days=1; UPDATE analytics.web_samples SET received_at=now()-interval '2 days'",
  )
  expect(await (await read('?days=30')).json()).toMatchObject({ retention: 1, total: { samples: 0 } })
  await env.db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE analytics_maintenance')
    for (const n of [3, 1, 0])
      expect((await tx.query('SELECT analytics.compact(3) AS n')).rows).toEqual([{ n }])
  })
  await env.db.exec('UPDATE analytics.sites SET batches_per_minute=1; DELETE FROM analytics.ingest_budget')
  expect((await send()).status).toBe(200)
  await env.db.exec("UPDATE analytics.ingest_budget SET minute_start=now()+interval '2 minutes'")
  expect((await send()).status).toBe(429)
  await env.db.exec('UPDATE analytics.sites SET enabled=false')
  expect((await send()).status).toBe(403)
})
