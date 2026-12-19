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
const sample = {
  id: crypto.randomUUID(),
  source: 'search',
  device: 'desktop',
  views: 1,
  active: 5,
  depth: null,
  contact: false,
}
const send = (visit: unknown, events: unknown[] = [], source = origin) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: source, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, visit }),
  })
const read = (subject = viewer, days = 14) =>
  adminApi(
    async () => subject,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request('/sites/' + site + '/behavior?days=' + days)
const rows = async () => ((await (await read()).json()) as { rows: unknown[] }).rows
test('recusa dados livres e origens desconhecidas sem gravar o lote', async () => {
  for (const change of [
    { source: 'example.com' },
    { url: 'private' },
    { depth: 42 },
    { active: -1 },
    { views: 1.5 },
    { device: 'unknown' },
    { contact: 1 },
  ]) {
    expect(
      (await send({ ...sample, ...change }, [{ id: crypto.randomUUID(), type: 'page_view' }])).status,
    ).toBe(400)
  }
  expect((await send(sample, [], 'https://other.example')).status).toBe(403)
  expect(
    (await send(sample, [{ type: 'custom', name: 'uncatalogued', id: crypto.randomUUID() }])).status,
  ).toBe(400)
  expect(await rows()).toEqual([])
  expect((await env.db.query('SELECT * FROM analytics.events')).rows).toEqual([])
})
test('uma sessão por chave, sem duplicar eventos, mantendo o progresso e a origem inicial', async () => {
  const first = [{ type: 'page_view', id: crypto.randomUUID() }]
  expect((await send(sample, first)).status).toBe(200)
  expect(await rows()).toEqual([
    { source: 'search', device: 'desktop', sessions: 1, engaged: 0, contacts: 0, depth: null, active: 5 },
  ])
  expect((await send({ ...sample, depth: 75, active: 35, contact: true, source: 'direct' })).status).toBe(200)
  expect(await (await send(sample, first)).json()).toEqual({ inserted: 0, duplicates: 1 })
  expect(await rows()).toEqual([
    { source: 'search', device: 'desktop', sessions: 1, engaged: 1, contacts: 1, depth: 75, active: 35 },
  ])
  expect((await read(crypto.randomUUID())).status).toBe(404)
  expect((await read(viewer, 3)).status).toBe(400)
})
test('consolida por sessão e preserva o resumo quando parte do lote expira', async () => {
  for (const props of [{ views: 2 }, { active: 10 }, { contact: true }, { active: 0 }]) {
    expect((await send({ ...sample, id: crypto.randomUUID(), ...props })).status).toBe(200)
  }
  await env.db.exec(
    "UPDATE analytics.sites SET retention_days=1; UPDATE analytics.visits SET started_at=now()-interval '3 days'",
  )
  const before = await rows()
  expect(before).toContainEqual({
    source: 'search',
    device: 'desktop',
    sessions: 4,
    engaged: 3,
    contacts: 1,
    depth: null,
    active: 20,
  })
  const compact = async () =>
    env.db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE analytics_maintenance')
      return (await tx.query<{ n: number }>('SELECT analytics.compact(3) AS n')).rows[0].n
    })
  expect(await compact()).toBe(3)
  expect(await rows()).toEqual(expect.arrayContaining(before))
  expect(await compact()).toBe(2)
  expect(await compact()).toBe(0)
  expect((await env.db.query('SELECT * FROM analytics.visits')).rows).toEqual([])
  expect(await rows()).toEqual(expect.arrayContaining(before))
  await env.db.exec('UPDATE analytics.visit_counts SET day=current_date-370')
  await compact()
  expect((await env.db.query('SELECT * FROM analytics.visit_counts')).rows).toEqual([])
})
