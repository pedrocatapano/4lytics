import { beforeAll, afterAll, test, expect } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { origin, site, sandbox, viewer, workspace } from '../tools/sandbox.ts'
import type { JourneyReport } from '../packages/contracts/journey.ts'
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

const report = async (days = 14) => {
  const result = await read(viewer, 'navigation?journey=1&days=' + days)
  expect(result.status).toBe(200)
  return ((await result.json()) as { journey: JourneyReport }).journey
}
function visit() {
  return {
    id: crypto.randomUUID(),
    views: 2,
    device: 'desktop',
    source: 'direct',
    depth: null,
    active: 20,
    contact: false,
    journey: {
      revision: 2,
      first: 'inicio',
      last: 'produto',
      limited: false,
      pages: [
        { page: 'inicio', seconds: 4 },
        { page: 'produto', seconds: 16 },
      ],
      sections: [{ page: 'produto', section: 'pricing', seconds: 10 }],
    },
  }
}
const send = (v: object, events: object[] = [], goals?: boolean) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, visit: v, goals }),
  })
test('rejeita resumos incoerentes, códigos de outro site e dados livres na API e na rotina SQL', async () => {
  const v = visit()
  expect((await read(crypto.randomUUID(), 'navigation?journey=1')).status).toBe(404)
  expect((await read(viewer, 'navigation?journey=1&days=2')).status).toBe(400)
  for (const override of [
    { first: 'outra' },
    { last: 'contato' },
    { last: 'https://teste' },
    { url: 'livre' },
    { revision: 0 },
    { pages: null },
    { sections: [{ page: 'inicio', section: 'pricing', seconds: 7 }] },
    { sections: [{ page: 'produto', section: 'desconhecido', seconds: 0 }] },
    { sections: [{ page: 'contato', section: 'pricing', seconds: 0 }] },
    { sections: [...v.journey.sections, ...v.journey.sections] },
    {
      pages: [
        { page: 'inicio', seconds: 9 },
        { page: 'produto', seconds: 13 },
      ],
    },
    { first: 'outra', pages: [{ page: 'outra', seconds: 4 }, v.journey.pages[1]] },
    { last: 'inicio', pages: [v.journey.pages[0], v.journey.pages[0]], sections: [] },
  ]) {
    const bad = { ...v, journey: { ...v.journey, ...override } }
    expect((await send(bad)).status).toBe(400)
    const batch = { events: [], visit: bad }
    await env.db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE analytics_collector')
      expect(
        (await tx.query('SELECT analytics.collect($1,$2,$3) AS n', [site, origin, JSON.stringify(batch)]))
          .rows,
      ).toEqual([{ n: -1 }])
    })
  }
  expect((await report()).total).toBe(0)
})
test('isola sessões abertas, mantém a primeira e a última página, não duplica e mede a cobertura', async () => {
  const v = visit()
  const early = {
    ...v,
    active: 4,
    views: 1,
    journey: { ...v.journey, last: 'inicio', revision: 1, pages: [v.journey.pages[0]], sections: [] },
  }
  for (const row of [
    early,
    v,
    early,
    v,
    { ...visit(), journey: undefined },
    { ...visit(), views: 1, journey: { ...early.journey, first: null, last: null, pages: [] } },
  ]) {
    expect((await send(row)).status).toBe(200)
  }
  const actual = await report()
  expect(actual).toMatchObject({ total: 3, measured: 2, closed: 0, unnamed: 1, unknownExits: 0 })
  expect(actual.pages).toMatchObject([
    { page: 'inicio', entries: 1, exits: 0 },
    { page: 'produto', entries: 0, exits: 0 },
  ])
  expect(actual.sections).toEqual([{ page: 'produto', section: 'pricing', sessions: 1, seconds: 10 }])
  expect(JSON.stringify(actual)).not.toContain(v.id)
  await env.db.exec(
    "UPDATE analytics.visits SET started_at=now()-interval '1 hour',last_activity_at=now()-interval '31 minutes'",
  )
  const ended = await report()
  expect(ended).toMatchObject({ closed: 2, unknownExits: 1 })
  expect(ended.pages[1]).toMatchObject({ closed: 1, exits: 1, attempts: 0 })
  expect(await (await read()).json()).not.toHaveProperty('journey')
})
test('distingue perda de resultado pendente, deduplica funis por sessão e respeita retenção', async () => {
  await env.db.query(
    `INSERT INTO analytics.goals(site_id,id,name,steps) SELECT $1,gen_random_uuid(),g,ARRAY['page_view:produto','custom:trial_started'] FROM unnest(ARRAY['a','b']) AS g`,
    [site],
  )
  const one = visit()
  const page = { page: 'produto', type: 'page_view' }
  const receipt = crypto.randomUUID()
  for (const events of [
    [page],
    [page, { type: 'custom', name: 'trial_started' }],
    [page, { type: 'custom', name: 'trial_started', id: receipt }],
  ]) {
    expect(
      (
        await send(
          {
            ...one,
            id: crypto.randomUUID(),
            views: 1,
            journey: { ...one.journey, first: 'produto', pages: [one.journey.pages[1]] },
          },
          events.map((e) => ({ id: crypto.randomUUID(), ...e })),
          true,
        )
      ).status,
    ).toBe(200)
  }
  await env.db.query('UPDATE analytics.goal_runs SET confirmed_at=now() WHERE receipt=$1', [receipt])
  await env.db.exec(
    "UPDATE analytics.visits SET started_at=now()-interval '25 hours', last_activity_at=now()-interval '23 hours'",
  )
  const row = (await report()).pages.find((p) => p.page === 'produto')
  expect(row).toMatchObject({ attempts: 3, lost: 1, pending: 1, single: 3, landed: 3 })
  await env.db.exec(
    "UPDATE analytics.sites SET retention_days=1; UPDATE analytics.visits SET started_at=now()-interval '2 days'",
  )
  expect(await report(90)).toMatchObject({ days: 1, total: 0, pages: [], sections: [] })
  await env.db.exec('SELECT analytics.compact(100)')
  expect((await env.db.query('SELECT journey FROM analytics.visits')).rows).toHaveLength(0)
})
