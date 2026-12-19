import { afterAll, beforeAll, expect, test } from 'vitest'
import { generateKeyPair, SignJWT } from 'jose'
import { adminApi, type Transaction } from '../services/admin/api.ts'
import { supabaseAuth } from '../services/admin/auth.ts'
import { site, sandbox, viewer, workspace } from '../tools/sandbox.ts'

let fixture: Awaited<ReturnType<typeof sandbox>>
let tx: Transaction
const owner = crypto.randomUUID()
const outsider = crypto.randomUUID()
beforeAll(async () => {
  fixture = await sandbox()
  tx = (run) => fixture.db.transaction((conn) => run((q, p) => conn.query(q, p)))
  await fixture.db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
}, 30000)
afterAll(async () => {
  await fixture?.db.close()
})

const input = {
  name: 'Aplicação',
  enabled: true,
  origins: ['https://app.example'],
  retentionDays: 14,
  catalog: [{ kind: 'custom', dimension: 'registered' }],
}
async function request(user: string | null, path: string, body?: unknown, method = 'POST') {
  return adminApi(async () => user, tx).request(
    path,
    body
      ? {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
}
test('nega acesso anônimo, isolando leitores inclusive para alterações', async () => {
  expect((await request(null, '/context')).status).toBe(401)
  expect(await (await request(outsider, '/context')).json()).toEqual({ workspaces: [], sites: [] })
  expect((await request(outsider, '/sites/' + site + '/summary')).status).toBe(404)
  expect((await request(viewer, '/sites/' + site + '/summary')).status).toBe(200)
  expect((await request(viewer, '/sites', { ...input, workspace })).status).toBe(403)
  expect((await request(viewer, '/sites/' + site, input, 'PUT')).status).toBe(403)
  expect((await request(owner, '/sites', { ...input, workspace: crypto.randomUUID() })).status).toBe(403)
})
test('cadastro, autorização do coletor, relatório, pausa e auditoria', async () => {
  const result = await request(owner, '/sites', { ...input, workspace })
  expect(result.status).toBe(201)
  const { id } = (await result.json()) as { id: string }
  const path = '/sites/' + id
  const collect = () =>
    fixture.app.request('/v1' + path + '/events', {
      method: 'POST',
      headers: { Origin: input.origins[0], 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [{ type: 'custom', name: 'registered', id: crypto.randomUUID() }] }),
    })
  expect((await collect()).status).toBe(200)
  const report = () => request(viewer, path + '/summary?days=7').then((r) => r.json())
  expect(await report()).toMatchObject({ siteId: id, rows: [{ kind: 'custom', total: 1 }] })
  expect((await request(owner, path, { ...input, catalog: [] }, 'PUT')).status).toBe(200)
  expect((await collect()).status).toBe(400)
  expect((await request(owner, path, { ...input, enabled: false }, 'PUT')).status).toBe(200)
  expect((await collect()).status).toBe(403)
  expect(await report()).toMatchObject({ rows: [{ total: 1 }] })
  expect(
    (
      await fixture.db.query('SELECT * FROM analytics.site_audit WHERE site_id=$1 AND actor_id=$2', [
        id,
        owner,
      ])
    ).rows,
  ).toHaveLength(3)
})
test('rejeita origens inseguras, campos desconhecidos, período inválido e transferência de propriedade', async () => {
  for (const origins of [
    ['http://app.example'],
    ['https://app.example/secret'],
    ['*'],
    ['https://user@app.example'],
  ])
    expect((await request(owner, '/sites', { ...input, workspace, origins })).status).toBe(400)
  expect((await request(owner, '/sites/' + site, { ...input, workspace }, 'PUT')).status).toBe(400)
  expect((await request(owner, '/sites/' + site + '/summary?days=999')).status).toBe(400)
})
test('valida assinatura assimétrica, emissor, audiência, vencimento e MFA', async () => {
  const pair = await generateKeyPair('ES256')
  const url = 'https://test.example'
  const verify = supabaseAuth(url, async () => pair.publicKey)
  const check = async (changes: Record<string, unknown>, key = pair.privateKey) => {
    const token = await new SignJWT({
      sub: owner,
      iss: url + '/auth/v1',
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 300,
      role: 'authenticated',
      aal: 'aal2',
      is_anonymous: false,
      ...changes,
    })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .sign(key)
    return verify(new Request('https://admin.example', { headers: { authorization: 'Bearer ' + token } }))
  }
  expect(await check({})).toBe(owner)
  for (const claims of [
    { aal: 'aal1' },
    { is_anonymous: true },
    { iss: 'wrong' },
    { aud: 'wrong' },
    { exp: 10 },
    { role: 'anon' },
  ])
    expect(await check(claims)).toBeNull()
  expect(await check({}, (await generateKeyPair('ES256')).privateKey)).toBeNull()
})
