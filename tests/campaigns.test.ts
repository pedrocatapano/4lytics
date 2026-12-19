import { test, expect, beforeAll, afterAll } from 'vitest'
import { site, viewer, origin, workspace, sandbox } from '../tools/sandbox.ts'
import { adminApi } from '../services/admin/api.ts'
let env: Awaited<ReturnType<typeof sandbox>>
const owner = crypto.randomUUID(),
  other = crypto.randomUUID()
beforeAll(async () => {
  env = await sandbox()
  await env.db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
  await env.db.query("INSERT INTO analytics.sites(id,name,workspace_id) VALUES ($1,'Outro',$2)", [
    other,
    workspace,
  ])
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const path = '/sites/' + site + '/campaigns'
const request = (user: string | null, route = path, body?: object) =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request(
    route,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
const goal = {
  name: 'Cadastro',
  steps: ['section_view:pricing', 'contact_clicked:email', 'custom:trial_started'],
}
const visit = () => ({
  id: crypto.randomUUID(),
  device: 'mobile',
  source: 'search',
  depth: null,
  views: 0,
  active: 0,
  contact: false,
})
const event = (step: number) => ({
  id: crypto.randomUUID(),
  ...[
    { type: 'section_view', section: 'pricing' },
    { type: 'contact_clicked', channel: 'email' },
    { type: 'custom', name: 'trial_started' },
  ][step],
})
const send = (events: object[], snapshot?: object, goals?: boolean) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, visit: snapshot, goals }),
  })

const campaign = {
  campaign: 'boas_vindas',
  source: 'newsletter',
  medium: 'email',
}
const add = async (input = campaign, route = path) => {
  const response = await request(owner, route, input)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}
const groups = async (query = '') =>
  (
    (await (await request(viewer, path + query)).json()) as {
      groups: {
        campaign: string | null
        sessions: number
        converted: number
      }[]
    }
  ).groups

test('catálogo só aceita combinações controladas, exige autorização e isola os sites', async () => {
  expect((await request(null)).status).toBe(401)
  for (const route of [path, path + '/catalog'])
    expect((await request(crypto.randomUUID(), route)).status).toBe(404)
  expect((await request(viewer, path, campaign)).status).toBe(403)
  expect((await request(viewer, path + '?days=31')).status).toBe(400)
  expect((await request(viewer, path + '?goal=' + crypto.randomUUID())).status).toBe(404)
  for (const invalid of [
    { source: 'alguem@example.org' },
    { medium: 'livre' },
    { campaign: 'https://site' },
    { term: 'nome' },
  ])
    expect((await request(owner, path, { ...campaign, ...invalid })).status).toBe(400)
  const id = await add(campaign, path.replace(site, other))
  expect((await send([], { ...visit(), campaign: id })).status).toBe(200)
  expect((await send([], { ...visit(), campaign: 'texto' })).status).toBe(400)
  expect(await groups()).toMatchObject([{ campaign: null, sessions: 1, source: 'search' }])
  expect(await (await request(viewer, path + '/catalog')).json()).toEqual([])
})
test('mantém a primeira atribuição e a contagem única por sessão mesmo com duas metas', async () => {
  const id = await add()
  const second = await add({ ...campaign, medium: 'social' })
  expect((await request(owner, path, campaign)).status).toBe(409)
  const base = path.replace('campaigns', 'goals')
  const goals: string[] = []
  for (const name of ['A', 'B']) {
    const res = await request(owner, base, { ...goal, name })
    goals.push(((await res.json()) as { id: string }).id)
  }
  const first = { ...visit(), campaign: id },
    plain = visit()
  const events = [event(0), event(1), event(2)]
  expect((await send(events, first, true)).status).toBe(200)
  expect((await send(events, { ...first, campaign: second, contact: true }, true)).status).toBe(200)
  await send([], plain)
  await send([], { ...plain, campaign: id })
  const find = async (query = '') => (await groups(query)).find((g) => g.campaign === id)
  expect(await find()).toMatchObject({
    converted: 0,
    sessions: 1,
    contacts: 1,
  })
  for (const key of goals) {
    expect(
      (
        await request(owner, base + '/' + key + '/confirm', {
          receipt: events[2].id,
        })
      ).status,
    ).toBe(200)
    expect(await find()).toMatchObject({ converted: 1, sessions: 1 })
    expect((await find('?goal=' + key))?.converted).toBe(1)
    if (key === goals[0]) expect((await find('?goal=' + goals[1]))?.converted).toBe(0)
  }
  expect((await groups()).find((g) => g.campaign === second)).toBeUndefined()
  const raw = await (await request(viewer)).text()
  expect(raw).not.toContain(first.id)
  expect(raw).not.toContain(events[2].id)
  const archive = path + '/' + id + '/archive'
  expect((await request(viewer, archive, {})).status).toBe(403)
  expect((await request(owner, archive, {})).status).toBe(200)
  expect(await (await request(viewer, path + '/catalog')).json()).toEqual([
    { ...campaign, id: second, medium: 'social' },
  ])
  expect((await send([], { ...visit(), campaign: id })).status).toBe(200)
  expect(await find()).toMatchObject({ sessions: 1, converted: 1 })
  expect(
    (await env.db.query('SELECT action FROM analytics.site_audit WHERE campaign_id=$1 ORDER BY action', [id]))
      .rows,
  ).toEqual([{ action: 'campaign_archived' }, { action: 'campaign_created' }])
  await env.db.query("UPDATE analytics.visits SET started_at=now()-interval '2 days' WHERE id=$1", [first.id])
  await env.db.query('UPDATE analytics.sites SET retention_days=1 WHERE id=$1', [site])
  expect(await find('?days=30')).toBeUndefined()
})
