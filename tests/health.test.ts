import { apiLatency } from '../apps/dashboard/latency.ts'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { adminApi, type Transaction } from '../services/admin/api.ts'
import { checkCollector } from '../services/admin/health.ts'
import { site, viewer, sandbox, workspace } from '../tools/sandbox.ts'
import type { StorageReport } from '../packages/contracts/health.ts'
let env: Awaited<ReturnType<typeof sandbox>>
let tx: Transaction
beforeAll(async () => {
  env = await sandbox()
  tx = (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p)))
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const path = '/sites/' + site
const probe = vi.fn(async () => Response.json({ status: 'alive' }))
const client = (user: string | null = viewer) => adminApi(async () => user, tx, probe)
test('checagens exigem sessão e vínculo antes de consultar o coletor', async () => {
  for (const route of ['/health', path + '/health', path + '/storage'])
    expect((await client(null).request(route)).status).toBe(401)
  for (const route of [path + '/health', path + '/storage'])
    expect((await client(crypto.randomUUID()).request(route)).status).toBe(404)
  expect((await client().request('/sites/x/health')).status).toBe(400)
  expect(probe).not.toHaveBeenCalled()
  const res = await client().request(path + '/health')
  expect(res.headers.get('Cache-Control')).toContain('no-store')
  expect(await res.json()).toMatchObject({
    database: { status: 'ok', ms: expect.any(Number) },
    collector: { status: 'ok', ms: expect.any(Number) },
  })
  expect(probe).toHaveBeenCalledTimes(1)
})
test('falha do banco preserva o teste independente da API e omite informações internas', async () => {
  const api = adminApi(
    async () => viewer,
    async () => {
      throw Error('segredo')
    },
    probe,
  )
  expect(await (await api.request('/health')).json()).toEqual({ status: 'alive' })
  expect(await (await api.request(path + '/health')).json()).toEqual({
    siteId: site,
    database: { status: 'failed' },
    collector: { status: 'unknown' },
  })
  const res = await api.request(path + '/storage')
  expect(res.status).toBe(503)
  expect(await res.text()).not.toContain('segredo')
})
test('indisponibilidade, configuração ausente e tempo esgotado são distintos', async () => {
  expect(await checkCollector()).toEqual({ status: 'unconfigured' })
  for (const reply of [
    Response.json({ status: 'alive' }, { status: 500 }),
    Response.json({ status: 'other' }),
    new Response('invalid'),
  ])
    expect(await checkCollector(async () => reply)).toEqual({ status: 'failed' })
  vi.useFakeTimers()
  try {
    let signal: AbortSignal | undefined
    const pending = checkCollector((s) => {
      signal = s
      return new Promise(() => {})
    })
    await vi.advanceTimersByTimeAsync(2001)
    expect(await pending).toEqual({ status: 'timeout' })
    expect(signal?.aborted).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})
test('armazenamento isola sites e separa eventos históricos das linhas que ocupam', async () => {
  const other = crypto.randomUUID()
  const usage = async () => (await (await client().request(path + '/storage')).json()) as StorageReport
  await env.db.query("INSERT INTO analytics.sites(id,workspace_id,name,enabled) VALUES($1,$2,'Outro',true)", [
    other,
    workspace,
  ])
  await env.db.query("INSERT INTO analytics.daily_counts VALUES ($1,current_date,'page_view',null,9000)", [
    other,
  ])
  expect((await usage()).groups.every((g) => g.rows === 0 && g.bytes === 0 && g.events === 0)).toBe(true)
  await env.db.query("INSERT INTO analytics.daily_counts VALUES ($1,current_date,'page_view',null,99)", [
    site,
  ])
  await env.db.query(
    "INSERT INTO analytics.events(site_id,id,received_at,kind) VALUES($1,gen_random_uuid(),now()-interval '40 days','page_view')",
    [site],
  )
  const result = await usage()
  expect(result.groups).toHaveLength(8)
  expect(result.groups.find((g) => g.category === 'events')).toMatchObject({
    expired: 1,
    events: 1,
    partial: false,
  })
  expect(result.groups.find((g) => g.category === 'daily_counts')).toMatchObject({ rows: 1, events: 99 })
  expect(result.groups.reduce((sum, g) => sum + g.bytes, 0)).toBeGreaterThan(0)
  expect(JSON.stringify(result)).not.toContain(other)
})
test('mediana e p95 consideram apenas respostas válidas, inclusive abaixo de um milissegundo', () => {
  expect(apiLatency([{ status: 'unknown' }, { status: 'failed' }])).toBeNull()
  expect(apiLatency([{ status: 'ok', ms: 7 }, { status: 'timeout' }, { status: 'ok', ms: 0 }])).toEqual({
    median: 3.5,
    p95: 7,
  })
  expect(apiLatency(Array.from({ length: 20 }, (_, i) => ({ status: 'ok', ms: 20 - i })))).toEqual({
    median: 10.5,
    p95: 19,
  })
})
test('limita o relatório de uma tabela grande e sinaliza resultado parcial', async () => {
  const id = crypto.randomUUID()
  await env.db.query(
    "INSERT INTO analytics.sites(id,workspace_id,name,enabled) VALUES($1,$2,'Volume',true)",
    [id, workspace],
  )
  await env.db.query(
    "INSERT INTO analytics.daily_counts SELECT $1,current_date-i,'page_view',null,2 FROM generate_series(1,50001) i",
    [id],
  )
  const result = (await (await client().request('/sites/' + id + '/storage')).json()) as StorageReport
  expect(result.groups.find((g) => g.category === 'daily_counts')).toMatchObject({
    rows: 50000,
    events: 100000,
    partial: true,
  })
}, 30000)
