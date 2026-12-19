import { test, expect, beforeAll, afterAll } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { addressVault, edgeAddress, canonical, regionId, type Network } from '../services/address.ts'
import { origin, site, viewer, workspace, sandbox } from '../tools/sandbox.ts'
import type { AccessReport } from '../packages/contracts/access.ts'
let env: Awaited<ReturnType<typeof sandbox>>
const owner = crypto.randomUUID()
const vault = addressVault('ab'.repeat(32))
let peer: Network | undefined
beforeAll(async () => {
  env = await sandbox({ vault, peer: () => peer })
  await env.db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const endpoint = '/sites/' + site + '/access'
function read(user: string | null, filter: object = {}, path = endpoint) {
  return adminApi(
    async () => user,
    (run) => env.db.transaction((tx) => run((q, p) => tx.query(q, p))),
    undefined,
    vault,
  ).request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(filter),
  })
}
async function report(filter: object = {}) {
  const r = await read(owner, filter)
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toContain('no-store')
  return (await r.json()) as AccessReport
}
const visit = () => ({
  id: crypto.randomUUID(),
  device: 'desktop',
  source: 'direct',
  views: 1,
  active: 5,
  depth: 25,
  contact: false,
})
const send = (snapshot: object, src = origin) =>
  env.app.request('/v1/sites/' + site + '/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: src,
      'X-Forwarded-For': '203.0.113.44',
      'CF-Connecting-IP': '203.0.113.45',
    },
    body: JSON.stringify({ events: [], visit: snapshot }),
  })
test('ignora IPs do cliente e exige rede confiável, sessão aceita e acesso de proprietário', async () => {
  const v = visit()
  expect((await send({ ...v, ip: '198.51.100.11' })).status).toBe(400)
  expect((await send(v)).status).toBe(200)
  peer = { ip: '203.0.113.1' }
  expect((await send(visit(), 'https://example.invalid')).status).toBe(403)
  expect((await read(null)).status).toBe(401)
  expect((await read(viewer)).status).toBe(403)
  expect((await read(crypto.randomUUID())).status).toBe(403)
  expect((await read(owner, {}, '/sites/' + crypto.randomUUID() + '/access')).status).toBe(403)
  for (const ip of ['abc', '203.0.113.1/24', '127.1', 'fe80::1%eth0'])
    expect((await read(owner, { ip })).status).toBe(400)
  expect((await report()).total).toBe(0)
})
test('endereço completo, histórico da sessão e cliques não duplicam em reenvios', async () => {
  const first = visit()
  peer = { ip: '2001:db8::42', city: 'Curitiba', region: 'Paraná', country: 'BR' }
  expect((await send({ ...first, clicks: 2 })).status).toBe(200)
  peer = { ip: '198.51.100.23' }
  for (const clicks of [5, 5, 1]) expect((await send({ ...first, clicks, active: 12 })).status).toBe(200)
  await send(visit())
  const log = await report({ ip: '2001:0db8:0:0:0:0:0:42' })
  expect(log).toMatchObject({
    total: 1,
    clicks: 5,
    measured: 1,
    active: 12,
    rows: [{ ip: '2001:db8::42', clicks: 5, city: 'Curitiba', country: 'BR', closed: false }],
  })
  expect(JSON.stringify(log)).not.toMatch(/sealed|lookup/)
  expect(await report({ ip: peer.ip })).toMatchObject({ total: 1, measured: 0, clicks: null })
  const rows = (await env.db.query('SELECT * FROM analytics.access_records')).rows
  expect(JSON.stringify(rows)).not.toMatch(/2001:db8|198\.51|Curitiba/)
  await env.db.transaction(async (t) => {
    await t.exec('SET LOCAL ROLE analytics_admin')
    await t.query("SELECT set_config('analytics.user_id',$1,true)", [viewer])
    expect((await t.query('SELECT * FROM analytics.access_records')).rows).toHaveLength(0)
  })
  await env.db.exec(
    "UPDATE analytics.visits SET started_at=now()-interval '26 hours',last_activity_at=now()-interval '25 hours'",
  )
  expect((await report()).rows[0].closed).toBe(true)
  await env.db.exec('UPDATE analytics.sites SET retention_days=1')
  expect(await report({ days: 30 })).toMatchObject({ total: 0, days: 1 })
  await env.db.exec('SELECT analytics.compact(100)')
  expect((await env.db.query('SELECT * FROM analytics.access_records')).rows).toHaveLength(0)
})
test('normaliza IPv6, isola pesquisas por site e detecta troca de mídia cifrada', async () => {
  const a = await vault.seal(site, viewer, { ip: '192.0.2.1' })
  const b = await vault.seal(site, viewer, { ip: '192.0.2.1' })
  expect(a.sealed).not.toBe(b.sealed)
  expect(a.lookup).toBe(b.lookup)
  expect(await vault.lookup(workspace, '192.0.2.1')).not.toBe(a.lookup)
  await expect(vault.open(site, owner, a.sealed)).rejects.toThrow()
  expect(canonical('2001:db8:0::a')).toBe('2001:db8::a')
  const req = new Request('https://local.example', { headers: { 'CF-Connecting-IP': '192.0.2.1' } })
  expect(edgeAddress(req)).toBeUndefined()
  const cf = Object.assign(req, { cf: { country: 'BR' } })
  expect(edgeAddress(cf)).toMatchObject({ ip: '192.0.2.1', country: 'BR' })
  cf.headers.set('CF-Worker', 'example.org')
  expect(edgeAddress(cf)).toBeUndefined()
})
test('pagina histórico de um IP e separa a soma de cliques do número de sessões', async () => {
  peer = { ip: '192.0.2.99' }
  for (let i = 0; i < 27; i++) await send({ ...visit(), clicks: i })
  const first = await report({ ip: peer.ip })
  const more = await report({ ip: peer.ip, page: 1 })
  expect(first.total).toBe(27)
  expect(first.clicks).toBe(351)
  expect(first.rows).toHaveLength(25)
  expect(more.rows).toHaveLength(2)
  expect(new Set([...first.rows, ...more.rows].map((r) => r.id)).size).toBe(27)
})
test('filtra o período inteiro, inclusive acessos fora da primeira página, sem expor chaves', async () => {
  const ip = '192.0.2.102'
  peer = { ip }
  for (let i = 0; i < 27; i++) await send({ ...visit(), clicks: i })
  const earlier = await report({ ip })
  const filtered = await report({
    ip,
    asOf: earlier.analysis!.asOf,
    filters: { address: [ip], device: ['desktop'], source: ['direct'], state: ['open'] },
    page: 1,
  })
  expect(filtered.total).toBe(27)
  expect(filtered.rows).toHaveLength(2)
  expect(filtered.analysis!.bins).toEqual(earlier.analysis!.bins)
  expect(filtered.analysis!.bins.reduce((s, b) => s + b.total, 0)).toBe(27)
  expect(filtered.analysis!.facets.address).toContainEqual({ value: ip, count: 27 })
  expect(filtered.analysis!.facets.location).toContainEqual({ value: 'Indisponível', count: 27 })
  expect(JSON.stringify(filtered)).not.toMatch(/sealed|lookup|location_key|[a-f0-9]{64}/)
  expect((await read(owner, { filters: { state: ['unknown'] } })).status).toBe(400)
  expect((await read(owner, { filters: { address: ['127.1'] } })).status).toBe(400)
  expect((await read(viewer, { filters: { location: ['Curitiba'] } })).status).toBe(403)
})
test('cruza localização da primeira coleta, origem e intervalo com paginação estável', async () => {
  peer = { ip: '198.51.100.5', city: 'Manaus', region: 'AM', country: 'BR' }
  const earlier = visit()
  expect(
    (await send({ ...earlier, device: 'tablet', source: 'search', clicks: 3, ended: true })).status,
  ).toBe(200)
  await env.db.query(
    "UPDATE analytics.visits SET started_at=now()-interval '4 hours',last_activity_at=now()-interval '3 hours' WHERE id=$1",
    [earlier.id],
  )
  peer = { ...peer, city: 'Porto Alegre', region: 'RS' }
  await send({ ...earlier, device: 'tablet', source: 'search', clicks: 4, ended: true })
  for (let i = 0; i < 26; i++) await send({ ...visit(), clicks: i })
  const initial = await report()
  expect(initial.rows.some((r) => r.id === earlier.id)).toBe(false)
  const filters = { location: ['Manaus, AM, BR'], device: ['tablet', 'mobile'], source: ['search'] }
  const r = await report({ filters })
  expect(r).toMatchObject({
    total: 1,
    active: 5,
    clicks: 4,
    rows: [{ id: earlier.id, closed: true, city: 'Manaus' }],
  })
  expect(r.analysis!.facets.location).toContainEqual({ value: 'Manaus, AM, BR', count: 1 })
  const bin = r.analysis!.bins.findIndex((b) => b.closed === 1)
  expect(bin).toBeGreaterThan(0)
  expect(await report({ bin })).toMatchObject({ total: 1, rows: [{ id: earlier.id }] })
  expect(await report({ filters, bin: 0 })).toMatchObject({ total: 0, rows: [], clicks: null })
  expect(await report({ filters: { ...filters, state: ['open'] } })).toMatchObject({ total: 0, rows: [] })
  await env.db.query('UPDATE analytics.access_records SET location_key=NULL WHERE visit_id=$1', [earlier.id])
  expect((await report({ filters })).total).toBe(1)
})
test('pagina IPs e localidades sem alterar as contagens e mantém o limite de início até atualizar', async () => {
  for (let i = 1; i <= 18; i++) {
    peer = { ip: '203.0.113.' + i, city: 'Cidade ' + i, country: 'BR' }
    expect((await send({ ...visit(), source: 'github' })).status).toBe(200)
  }
  const filters = { source: ['github'] }
  const first = await report({ filters })
  expect(first.total).toBe(18)
  expect(first.analysis!.facets.location).toHaveLength(15)
  const anchor = first.analysis!.asOf
  peer = { ip: '203.0.113.221', city: 'Outra', country: 'BR' }
  await send({ ...visit(), source: 'github' })
  const next = await report({ filters, asOf: anchor, facetPages: { address: 1, location: 1 } })
  expect(next.total).toBe(first.total)
  expect(next.analysis!.bins).toEqual(first.analysis!.bins)
  for (const key of ['address', 'location'] as const) {
    const values = [...first.analysis!.facets[key], ...next.analysis!.facets[key]]
    expect(new Set(values.map((v) => v.value)).size).toBe(first.analysis!.sizes[key])
    expect(values.reduce((a, v) => a + v.count, 0)).toBe(18)
  }
  expect((await report({ filters })).total).toBe(19)
})

test('agrega países antes de paginar e cruza país, IP, cidade, intervalo e sessões sem país', async () => {
  const ip = '203.0.113.201'
  peer = { ip, country: 'pt', city: 'Lisboa' }
  const first = visit()
  expect((await send({ ...first, source: 'linkedin', clicks: 8 })).status).toBe(200)
  await env.db.query("UPDATE analytics.visits SET started_at=now()-interval '2 hours' WHERE id=$1", [
    first.id,
  ])
  peer = { ip, country: 'BR', city: 'Recife' }
  await send({ ...first, source: 'linkedin', clicks: 9 })
  await send({ ...visit(), source: 'linkedin', clicks: 3 })
  peer = { ip, country: 'XX' }
  await send({ ...visit(), source: 'linkedin', clicks: 2 })
  peer = { ip }
  await send({ ...visit(), source: 'linkedin', clicks: 1 })
  const data = await report({ ip })
  expect(data.analysis?.countries).toEqual([
    { code: '--', count: 2 },
    { code: 'BR', count: 1 },
    { code: 'PT', count: 1 },
  ])
  const all = await report()
  expect(all.total).toBeGreaterThan(25)
  expect(all.analysis!.countries!.reduce((n, r) => n + r.count, 0)).toBe(all.total)
  const pt = await report({ country: 'PT', filters: { source: ['linkedin'], location: ['Lisboa, pt'] } })
  expect(pt).toMatchObject({
    total: 1,
    clicks: 9,
    rows: [{ id: first.id }],
    analysis: { countries: [{ code: 'PT', count: 1 }] },
  })
  const bin = data.analysis!.bins.findIndex((b) => b.total > 0)
  expect((await report({ ip, bin })).analysis?.countries).toEqual([{ code: 'PT', count: 1 }])
  expect((await report({ ip, country: '--' })).total).toBe(2)
  expect((await report({ ip, country: 'DE' })).analysis?.countries).toEqual([])
  expect((await read(owner, { country: 'Brasil' })).status).toBe(400)
  expect((await read(viewer, { country: 'PT' })).status).toBe(403)
  expect(JSON.stringify(data)).not.toMatch(/country_key|sealed|[a-f0-9]{64}/)
  expect(await vault.countryKey(site, 'PT')).not.toBe(await vault.countryKey(workspace, 'PT'))
  await env.db.query('UPDATE analytics.access_records SET country_key=NULL WHERE visit_id=$1', [first.id])
  expect((await report({ ip, country: 'PT' })).total).toBe(1)
})

test('identifica siglas e nomes pelo país sem inventar regiões para conexões desconhecidas', () => {
  for (const [country, region, code] of [
    ['BR', 'SP', 'BR-SP'],
    ['BR', 'Sao Paulo', 'BR-SP'],
    ['BR', 'São Paulo', 'BR-SP'],
    ['BR', 'BR-SP', 'BR-SP'],
    ['PT', 'Lisboa', 'PT-11'],
    ['US', 'Texas', 'US-TX'],
    ['DE', 'Berlim', 'DE-BE'],
    ['JP', 'Tóquio', 'JP-13'],
  ]) {
    expect(regionId({ ip: '192.0.2.42', country, region })).toBe(code)
  }
  expect(regionId({ ip: '192.0.2.42', country: 'BR', regionCode: 'MG' })).toBe('BR-MG')
  expect(regionId({ ip: '192.0.2.42', country: 'BR' })).toBe('--')
  expect(regionId({ ip: '192.0.2.42', country: 'BR', region: 'Outra' })).toBe('~Outra')
})
test('filtra estados no servidor, mantém os outros grupos e respeita a primeira rede e o legado', async () => {
  await env.db.exec('UPDATE analytics.sites SET batches_per_minute=300')
  const ip = '192.0.2.199'
  const first = visit()
  peer = { ip, country: 'BR', region: 'SP', city: 'Santos' }
  await send({ ...first, clicks: 4 })
  peer = { ip, country: 'BR', region: 'Minas Gerais' }
  await send({ ...first, clicks: 5 })
  await send({ ...visit(), clicks: 3 })
  peer = { ip, country: 'BR', region: 'São Paulo', city: 'Campinas' }
  for (let i = 0; i < 26; i++) expect((await send({ ...visit(), clicks: 1 })).status).toBe(200)
  peer = { ip, country: 'BR' }
  await send(visit())
  const filter = { country: 'BR', region: 'BR-SP', ip }
  const r = await report(filter)
  expect(r.total).toBe(27)
  expect(r.rows).toHaveLength(25)
  expect(r.clicks).toBe(31)
  expect(r.analysis?.bins.reduce((n, b) => n + b.total, 0)).toBe(27)
  expect(r.analysis?.regions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'BR-SP', count: 27 }),
      expect.objectContaining({ code: 'BR-MG', count: 1 }),
      expect.objectContaining({ code: '--', count: 1 }),
    ]),
  )
  expect((await report({ ...filter, page: 1 })).analysis?.regions).toEqual(r.analysis?.regions)
  expect((await report({ ...filter, region: '--' })).total).toBe(1)
  expect((await report({ ...filter, region: 'BR-BA' })).total).toBe(0)
  expect((await read(owner, { region: 'BR-SP' })).status).toBe(400)
  expect((await read(owner, { country: 'US', region: 'BR-SP' })).status).toBe(400)
  expect((await read(viewer, filter)).status).toBe(403)
  await env.db.query('UPDATE analytics.access_records SET region_key=NULL WHERE visit_id=$1', [first.id])
  expect((await report({ ...filter, filters: { location: ['Santos, SP, BR'] } })).total).toBe(1)
  expect(JSON.stringify(r)).not.toMatch(/region_key|sealed|[a-f0-9]{64}/)
})
