import { beforeAll, afterAll, test, expect, vi } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { origin, site, sandbox, viewer, workspace } from '../tools/sandbox.ts'
import { createTracker, type TrackerEvent } from '../packages/tracker-sdk/index.ts'
let env: Awaited<ReturnType<typeof sandbox>>
beforeAll(async () => {
  env = await sandbox()
  await env.db.query(
    "INSERT INTO analytics.catalog(site_id,kind,dimension) VALUES ($1,'page_view','inicio'),($1,'page_view','produto'),($1,'page_view','contato')",
    [site],
  )
  const other = crypto.randomUUID()
  await env.db.query(
    "INSERT INTO analytics.sites(id,workspace_id,name,enabled) VALUES ($1,$2,'Outro',true)",
    [other, workspace],
  )
  await env.db.query(
    "INSERT INTO analytics.catalog(site_id,kind,dimension) VALUES ($1,'page_view','outra')",
    [other],
  )
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const read = (user: string | null = viewer, query = 'navigation?days=14') =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request('/sites/' + site + '/' + query)
const rows = async () => ((await (await read()).json()) as { rows: unknown[] }).rows
const page = (code?: string, previous?: string) => ({
  id: crypto.randomUUID(),
  type: 'page_view',
  page: code,
  previous,
})
const section = (code?: string) => ({
  id: crypto.randomUUID(),
  type: 'section_view',
  section: 'pricing',
  page: code,
})
const send = (events: object[]) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
  })
test('valida cada página, seção e contexto inclusive no banco antes de inserir o lote', async () => {
  expect((await read(null)).status).toBe(401)
  expect((await read(crypto.randomUUID())).status).toBe(404)
  expect((await read(viewer, 'navigation?days=500')).status).toBe(400)
  for (const invalid of [
    page('/inicio?q=x'),
    page('outra'),
    page('produto', 'outra'),
    page(undefined, 'inicio'),
    section('outra'),
    { ...page('inicio'), url: 'private' },
    { ...section('produto'), page: null },
    { ...page('produto'), previous: 123 },
  ]) {
    const events = [page('inicio'), invalid]
    expect((await send(events)).status).toBe(400)
    await env.db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE analytics_collector')
      expect(
        (await tx.query('SELECT analytics.collect($1,$2,$3) AS n', [site, origin, JSON.stringify(events)]))
          .rows,
      ).toEqual([{ n: -1 }])
    })
  }
  expect(await rows()).toEqual([])
})
test('conserva caminhos e seções após deduplicação, desativação e consolidação parcial', async () => {
  const events = [
    page(),
    page('inicio'),
    page('produto', 'inicio'),
    page('produto', 'contato'),
    section('produto'),
    section(),
    page('produto', 'inicio'),
  ]
  expect(await (await send(events)).json()).toEqual({ inserted: 7, duplicates: 0 })
  expect(await (await send(events)).json()).toEqual({ inserted: 0, duplicates: 7 })
  const before = await rows()
  expect(before).toHaveLength(6)
  expect(before).toContainEqual({ kind: 'page_view', dimension: 'produto', context: 'inicio', total: 2 })
  expect(before).toContainEqual({ kind: 'section_view', dimension: 'pricing', context: 'produto', total: 1 })
  expect(before).toContainEqual({ kind: 'page_view', dimension: null, context: null, total: 1 })
  expect((await read(viewer, 'live?minutes=5')).status).toBe(404)
  await env.db.exec(
    "UPDATE analytics.catalog SET enabled=false WHERE dimension='inicio'; UPDATE analytics.sites SET retention_days=1; UPDATE analytics.events SET received_at=now()-interval '9 days'",
  )
  expect((await send([page('produto', 'inicio')])).status).toBe(400)
  expect(await (await read(viewer, 'navigation?days=7')).json()).toMatchObject({ rows: [] })
  for (const n of [3, 3, 1, 0]) {
    await env.db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE analytics_maintenance')
      expect((await tx.query('SELECT analytics.compact(3) AS n')).rows).toEqual([{ n }])
    })
    expect(await rows()).toEqual(before)
  }
  const summary = (await (await read(viewer, 'summary?days=14')).json()) as { rows: unknown[] }
  expect(summary.rows).toContainEqual({
    day: expect.any(String),
    kind: 'page_view',
    dimension: 'produto',
    total: 3,
  })
})
test('o SDK forma transições entre lotes e limpa o contexto ao omitir a página, expirar ou revogar', async () => {
  const bodies: object[] = []
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) => {
    bodies.push(...JSON.parse(String(init.body)).events)
    return new Response()
  })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const tracker = createTracker({ siteId: site, collector: origin })
  const view = (page: string) => tracker.track({ type: 'page_view', page })
  try {
    expect(view('inicio')).toBe(false)
    tracker.setConsent(true)
    expect(view('/inicio?segredo')).toBe(false)
    expect(tracker.track({ type: 'page_view', page: 'inicio', previous: 'outra' } as TrackerEvent)).toBe(
      false,
    )
    view('inicio')
    await tracker.flush()
    view('produto')
    tracker.track({ type: 'section_view', section: 'pricing' })
    tracker.track({ type: 'page_view' })
    view('contato')
    await tracker.flush()
    clock.mockReturnValue(1801000)
    view('inicio')
    await tracker.flush()
    tracker.setConsent(false)
    tracker.setConsent(true)
    view('produto')
    await tracker.flush()
    const id = expect.any(String)
    expect(bodies).toEqual([
      { type: 'page_view', id, page: 'inicio' },
      { type: 'page_view', id, page: 'produto', previous: 'inicio' },
      { type: 'section_view', id, section: 'pricing', page: 'produto' },
      { id, type: 'page_view' },
      { type: 'page_view', id, page: 'contato' },
      { type: 'page_view', id, page: 'inicio' },
      { type: 'page_view', id, page: 'produto' },
    ])
  } finally {
    tracker.destroy()
    clock.mockRestore()
    vi.unstubAllGlobals()
  }
})
