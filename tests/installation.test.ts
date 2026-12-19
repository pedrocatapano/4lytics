import { afterAll, beforeAll, expect, test } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { sandbox, site, viewer, origin, workspace } from '../tools/sandbox.ts'
let env: Awaited<ReturnType<typeof sandbox>>
beforeAll(async () => {
  env = await sandbox()
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const check = (body: object = {}, user: string | null = viewer, id = site) =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request('/sites/' + id + '/installation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
test('diagnóstico exige associação e aceita somente um recibo opcional', async () => {
  expect((await check({}, null)).status).toBe(401)
  expect((await check({}, crypto.randomUUID())).status).toBe(404)
  expect((await check({}, viewer, 'invalid')).status).toBe(400)
  expect((await check({ receipt: 'private' })).status).toBe(400)
  expect((await check({ url: 'https://example.test' })).status).toBe(400)
  const response = await check()
  expect(response.headers.get('cache-control')).toContain('no-store')
  expect(await response.json()).toEqual({
    siteId: site,
    enabled: true,
    configured: true,
    latest: null,
    matched: null,
  })
})
test('só confirma a visualização indicada para o site nos últimos quinze minutos', async () => {
  const receipt = crypto.randomUUID(),
    section = crypto.randomUUID(),
    other = crypto.randomUUID()
  await env.db.query(
    "INSERT INTO analytics.sites(id,workspace_id,name,enabled) VALUES ($1,$2,'Segundo',true)",
    [other, workspace],
  )
  const post = await env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      events: [
        { id: receipt, type: 'page_view' },
        { id: section, type: 'section_view', section: 'pricing' },
      ],
    }),
  })
  expect(post.status).toBe(200)
  expect(await (await check({ receipt })).json()).toEqual({
    siteId: site,
    enabled: true,
    configured: true,
    latest: expect.any(String),
    matched: true,
  })
  expect(await (await check({ receipt }, viewer, other)).json()).toMatchObject({
    configured: false,
    latest: null,
    matched: false,
  })
  expect(await (await check({ receipt: section })).json()).toMatchObject({ matched: false })
  expect(await (await check({ receipt: crypto.randomUUID() })).json()).toMatchObject({ matched: false })
  await env.db.exec(
    "UPDATE analytics.sites SET enabled=false; UPDATE analytics.events SET received_at=now()-interval '16 minutes'",
  )
  expect(await (await check({ receipt })).json()).toMatchObject({
    enabled: false,
    latest: expect.any(String),
    matched: false,
  })
  await env.db.exec("UPDATE analytics.events SET received_at=now()-interval '25 hours'")
  expect(await (await check({ receipt })).json()).toMatchObject({ latest: null, matched: false })
})
