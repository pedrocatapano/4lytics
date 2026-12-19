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
const path = '/sites/' + site + '/goals'
const request = (user: string | null, route = path, body?: object) =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request(
    route,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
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
test('metas exigem proprietário e duas a cinco etapas distintas com resultado personalizado', async () => {
  expect((await request(null)).status).toBe(401)
  expect((await request(crypto.randomUUID())).status).toBe(404)
  expect((await request(viewer, path, goal)).status).toBe(403)
  expect((await request(viewer, path + '?days=91')).status).toBe(400)
  for (const steps of [
    goal.steps.slice(0, 2),
    goal.steps.slice(2),
    [goal.steps[0], goal.steps[0], goal.steps[2]],
    ['section_view:invalida', goal.steps[2]],
    ['section_view:/url', goal.steps[2]],
  ]) {
    expect((await request(owner, path, { ...goal, steps })).status).toBe(400)
  }
  expect((await request(owner, '/sites/' + other + '/goals', goal)).status).toBe(400)
})
test('ordena, deduplica, separa visitas e exige confirmação auditada do recibo final', async () => {
  const created = await request(owner, path, goal)
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  expect((await request(owner, path, goal)).status).toBe(409)
  const groups = async () => ((await (await request(viewer)).json()) as { groups: unknown[] }).groups
  const first = visit(),
    another = visit()
  expect((await send([event(0)], undefined, true)).status).toBe(400)
  expect((await send([event(0), event(1), event(2)], first)).status).toBe(200)
  expect(await groups()).toEqual([])
  const early = event(2),
    click = event(1)
  expect((await send([early, click, event(0), event(0)], first, true)).status).toBe(200)
  expect((await send([click, early], first, true)).status).toBe(200)
  expect((await send([event(1), event(2)], another, true)).status).toBe(200)
  const row = { goal: id, stage: 1, total: 1, source: 'search', device: 'mobile', confirmed: 0, closed: 0 }
  expect(await groups()).toEqual([row])
  const finish = event(2)
  const complete = [event(1), finish, event(2)]
  expect((await send(complete, first, true)).status).toBe(200)
  expect(await (await send(complete, first, true)).json()).toEqual({ inserted: 0, duplicates: 3 })
  expect(await groups()).toEqual([{ ...row, stage: 3 }])
  const confirm = path + '/' + id + '/confirm'
  const receipt = { receipt: finish.id }
  expect((await request(viewer, confirm, receipt)).status).toBe(403)
  expect((await request(owner, confirm, { receipt: early.id })).status).toBe(404)
  expect((await request(owner, confirm.replace(site, other), receipt)).status).toBe(404)
  for (let i = 0; i < 2; i++) expect((await request(owner, confirm, receipt)).status).toBe(200)
  expect(await groups()).toEqual([{ ...row, stage: 3, confirmed: 1 }])
  const raw = await (await request(viewer)).text()
  expect(raw).not.toContain(first.id)
  expect(raw).not.toContain(finish.id)
  expect((await request(viewer, path + '/' + id + '/archive', {})).status).toBe(403)
  expect((await request(owner, path + '/' + id + '/archive', {})).status).toBe(200)
  await send([event(0), event(1), event(2)], another, true)
  expect(await groups()).toEqual([{ ...row, stage: 3, confirmed: 1 }])
  const actions = await env.db.query<{ action: string }>(
    'SELECT action FROM analytics.site_audit WHERE goal_id=$1 ORDER BY action',
    [id],
  )
  expect(actions.rows.map((r) => r.action)).toEqual(['goal_archived', 'goal_confirmed', 'goal_created'])
  await env.db.exec("UPDATE analytics.visits SET started_at=now()-interval '31 days'")
  await env.db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE analytics_maintenance; SELECT analytics.compact(100)')
  })
  expect((await env.db.query('SELECT stage FROM analytics.goal_runs')).rows).toHaveLength(0)
})
test('encerra progresso após 24 horas e mantém o histórico agregado no relatório enquanto houver detalhe', async () => {
  const creation = await request(owner, path, { ...goal, name: 'Outro funil' })
  expect(creation.status).toBe(201)
  const v = visit()
  expect((await send([event(0)], v, true)).status).toBe(200)
  await env.db.query("UPDATE analytics.visits SET started_at=now()-interval '25 hours' WHERE id=$1", [v.id])
  expect((await send([event(1), event(2)], v, true)).status).toBe(200)
  expect(await (await request(viewer)).json()).toMatchObject({ groups: [{ stage: 1, closed: 1 }] })
})
