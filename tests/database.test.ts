import { afterAll, beforeAll, expect, test } from 'vitest'
import { sandbox, site, origin, viewer } from '../tools/sandbox.ts'
import { dailySummary } from '../services/reports/summary.ts'

let env: Awaited<ReturnType<typeof sandbox>>
const other = crypto.randomUUID()
const otherViewer = crypto.randomUUID()
const workspace = crypto.randomUUID()
const body = (kind = 'trial_started') => JSON.stringify([
  { type: 'custom', name: kind, id: crypto.randomUUID() },
])

beforeAll(async () => {
  env = await sandbox()
  await env.db.query('INSERT INTO analytics.workspaces VALUES ($1, $2)', [workspace, 'Outro'])
  await env.db.query("INSERT INTO analytics.memberships VALUES ($1, $2, 'owner')", [workspace, otherViewer])
  await env.db.query(`INSERT INTO analytics.sites (id, workspace_id, enabled, retention_days, batches_per_minute)
    VALUES ($1, $2, true, 1, 1)`, [other, workspace])
  await env.db.query('INSERT INTO analytics.origins VALUES ($1,$2)', [other, origin])
  await env.db.query("INSERT INTO analytics.catalog VALUES ($1, 'custom', 'new_order', true)", [other])
}, 30000)
afterAll(async () => { await env?.db.close() })

function collect(id: string, events: string, source = origin) {
  return env.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE analytics_collector')
    return (await tx.query<{n:number|null}>('SELECT analytics.collect($1,$2,$3) AS n',
      [id, source, events])).rows[0].n
  })
}

function read(user: string | undefined, sql: string, args: string[] = []) {
  return env.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE analytics_reader')
    if (user) await tx.query("SELECT set_config('analytics.user_id',$1,true)", [user])
    return (await tx.query(sql, args)).rows
  })
}

function compact(limit = 100) {
  return env.db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE analytics_maintenance')
    return (await tx.query<{n:number}>('SELECT analytics.compact($1) AS n', [limit])).rows[0].n
  })
}

test('não autoriza acesso direto do coletor nem manutenção pelo leitor', async () => {
  for (const sql of [
    'SELECT * FROM analytics.events', 'SELECT * FROM analytics.origins',
    'DELETE FROM analytics.events', 'SELECT analytics.compact()',
    'INSERT INTO analytics.events (site_id, id, kind) VALUES (gen_random_uuid(),gen_random_uuid(),\'page_view\')',
  ]) {
    await expect(env.db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE analytics_collector')
      await tx.exec(sql)
    })).rejects.toMatchObject({ code: '42501' })
  }
  await expect(read(viewer, 'SELECT analytics.compact()')).rejects.toMatchObject({ code: '42501' })
  await expect(read(viewer, 'UPDATE analytics.sites SET enabled = false')).rejects.toMatchObject({ code: '42501' })
  await expect(read(viewer, 'SELECT analytics.collect($1,$2,$3)', [site, origin, body()]))
    .rejects.toMatchObject({ code: '42501' })
})

test('RLS limita a leitura por associação sem contaminar a próxima transação', async () => {
  const sql = 'SELECT id FROM analytics.sites'
  expect(await read(viewer, sql)).toEqual([{ id: site }])
  expect(await read(undefined, sql)).toEqual([])
  expect(await read(otherViewer, sql)).toEqual([{ id: other }])
  expect(await read(crypto.randomUUID(), sql)).toEqual([])
  expect(await read(viewer, 'SELECT * FROM analytics.catalog WHERE site_id=$1', [other])).toEqual([])
  expect(await read(otherViewer, 'SELECT * FROM analytics.origins WHERE site_id=$1', [site])).toEqual([])
  await env.db.transaction(async tx => {
    await tx.query('DELETE FROM analytics.memberships WHERE user_id=$1', [otherViewer])
    await tx.exec('SET LOCAL ROLE analytics_reader')
    await tx.query("SELECT set_config('analytics.user_id',$1,true)", [otherViewer])
    expect((await tx.query(sql)).rows).toEqual([])
    await tx.rollback()
  })
})

test('catálogo do banco valida dimensão, estrutura e origem mesmo sem a API', async () => {
  expect(await collect(site, body('new_order'))).toBe(-1)
  expect(await collect(site, body(), 'https://invalid.example')).toBeNull()
  expect(await collect(site, JSON.stringify([{ id: crypto.randomUUID(), type: 'page_view', extra: 'blocked' }]))).toBe(-1)
  expect(await collect(site, body())).toBe(1)
  await env.db.query("UPDATE analytics.catalog SET enabled=false WHERE site_id=$1 AND kind='custom'", [site])
  expect(await collect(site, body())).toBe(-1)
  await env.db.query("UPDATE analytics.catalog SET enabled=true WHERE site_id=$1 AND kind='custom'", [site])
  expect(await read(otherViewer, dailySummary, [site])).toEqual([])
})

test('compõe o histórico sem dupla contagem e respeita retenção individual', async () => {
  const insert = `INSERT INTO analytics.events(site_id,id,received_at,kind)
    VALUES ($1,gen_random_uuid(),now() - interval '48 hours','page_view')`
  await env.db.query(insert, [site])
  await env.db.query(insert, [other])
  await env.db.query(insert, [other])
  const report = () => read(otherViewer, dailySummary, [other])
  const before = await report()
  expect(before).toEqual([{ day: expect.any(String), kind: 'page_view', dimension: null, total: 2 }])
  expect(await compact(1)).toBe(1)
  expect(await report()).toEqual(before)
  expect(await compact()).toBe(1)
  expect(await compact()).toBe(0)
  expect(await report()).toEqual(before)
  expect(await read(viewer, dailySummary, [other])).toEqual([])
  expect(await read(otherViewer, 'SELECT * FROM analytics.events')).toEqual([])
  expect(await read(viewer, "SELECT kind FROM analytics.events WHERE kind='page_view'")).toHaveLength(1)
  expect(await read(otherViewer, 'SELECT total::int FROM analytics.daily_counts')).toEqual([{ total: 2 }])
})

test('descarta históricos vencidos mesmo após manutenção atrasada e site desativado', async () => {
  await env.db.query('UPDATE analytics.sites SET enabled=false WHERE id=$1', [other])
  await env.db.query(`INSERT INTO analytics.events(site_id,id,received_at,kind)
    VALUES ($1,gen_random_uuid(),now() - interval '400 days','page_view')`, [other])
  await env.db.query(`INSERT INTO analytics.daily_counts VALUES ($1,current_date-400,'page_view',NULL,99)`, [other])
  expect(await compact()).toBe(1)
  expect((await env.db.query('SELECT * FROM analytics.daily_counts WHERE day < current_date-365')).rows).toEqual([])
  await env.db.query('UPDATE analytics.sites SET enabled=true WHERE id=$1', [other])
  await expect(compact(0)).rejects.toThrow('invalid batch limit')
})
