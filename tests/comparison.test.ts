import { beforeAll, afterAll, test, expect } from 'vitest'
import { adminApi } from '../services/admin/api.ts'
import { periods, offset, type Comparison } from '../packages/contracts/comparison.ts'
import { site, viewer, sandbox, workspace } from '../tools/sandbox.ts'

let env: Awaited<ReturnType<typeof sandbox>>
let today: string
beforeAll(async () => {
  env = await sandbox()
  today = (
    await env.db.query<{ day: string }>("SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day")
  ).rows[0].day
}, 30000)
afterAll(async () => {
  await env?.db.close()
})
const get = (query = 'days=7', user: string | null = viewer) =>
  adminApi(
    async () => user,
    (run) => env.db.transaction((conn) => run((q, p) => conn.query(q, p))),
  ).request('/sites/' + site + '/comparison?' + query)
test('intervalos UTC incluem o dia bissexto, atravessam o ano e respeitam os 365 dias retidos', () => {
  expect(periods('2024-03-01', 2)).toMatchObject({
    start: '2024-02-28',
    end: '2024-02-29',
    previousStart: '2024-02-26',
    previousEnd: '2024-02-27',
  })
  expect(periods('2025-01-03', 3)?.start).toBe('2024-12-31')
  expect(periods(today, 90, offset(today, -1), offset(today, -275))?.previousStart).toBe(offset(today, -364))
  expect(periods(today, 90, offset(today, -1), offset(today, -276))).toBeUndefined()
})
test('exige vínculo e rejeita período inválido, em aberto, sobreposto ou expirado', async () => {
  expect((await get('', null)).status).toBe(401)
  expect((await get('', crypto.randomUUID())).status).toBe(404)
  for (const query of [
    'days=0',
    'days=91',
    'days=2.1',
    'end=' + today,
    'end=' + offset(today, 1),
    'end=' + offset(today, -360),
    'days=7&previousEnd=' + offset(today, -7),
    'days=7&previousEnd=2025-02-30',
    'other=1',
  ]) {
    expect((await get(query)).status, query).toBe(400)
  }
  expect(await (await get('')).json()).toMatchObject({ days: 14, rows: [] })
})
test('combina detalhes e agregados, exclui hoje, lacunas e outros sites e mantém totais após compactar', async () => {
  await env.db.query(
    "INSERT INTO analytics.catalog(site_id,kind,dimension) VALUES ($1,'page_view','inicio')",
    [site],
  )
  const other = crypto.randomUUID()
  await env.db.query("INSERT INTO analytics.sites(id,workspace_id,name) VALUES ($1,$2,'Outro')", [
    other,
    workspace,
  ])
  await env.db.query(
    `INSERT INTO analytics.events(site_id,id,kind,dimension,received_at)
 SELECT $1,gen_random_uuid(),'page_view','inicio',((now() AT TIME ZONE 'UTC')::date-d)::timestamp AT TIME ZONE 'UTC' FROM unnest(ARRAY[0,1,7,8,14,15]) d`,
    [site],
  )
  await env.db.query(
    `INSERT INTO analytics.daily_counts(site_id,day,kind,dimension,total)
 VALUES ($1,$3::date-7,'page_view','inicio',8),($1,$3::date-8,'contact_clicked','email',2),($2,$3::date-4,'page_view','outra',500)`,
    [site, other, today],
  )
  await env.db.query(
    `INSERT INTO analytics.visits(site_id,id,started_at,device,source,active,views,depth,contact)
 VALUES ($1,gen_random_uuid(),($2::date-7)::timestamp AT TIME ZONE 'UTC','desktop','search',12,1,NULL,false)`,
    [site, today],
  )
  await env.db.query(
    `INSERT INTO analytics.visit_counts(site_id,day,device,source,depth,sessions,active_seconds,engaged,contacts)
 VALUES ($1,$2::date-7,'desktop','search',NULL,7,50,3,1),($1,$2::date-14,'mobile','direct',NULL,1,0,0,0)`,
    [site, today],
  )
  const load = async (q?: string) => {
    const r = await get(q)
    expect(r.status).toBe(200)
    return (await r.json()) as Comparison
  }
  const before = await load()
  expect(before.rows).toHaveLength(7)
  expect(before.rows).toContainEqual({
    day: offset(today, -7),
    kind: 'views',
    dimension: 'inicio',
    total: 9,
    engaged: 0,
  })
  expect(before.rows).toContainEqual({
    day: offset(today, -7),
    kind: 'sessions',
    dimension: 'search',
    total: 8,
    engaged: 4,
  })
  expect(before.rows).toContainEqual({
    day: offset(today, -8),
    kind: 'clicks',
    dimension: 'email',
    total: 2,
    engaged: 0,
  })
  const custom = await load('days=1&end=' + offset(today, -7) + '&previousEnd=' + offset(today, -14))
  expect(custom.rows).toHaveLength(4)
  expect(custom.rows.every((r) => [custom.end, custom.previousEnd].includes(r.day))).toBe(true)
  await env.db.exec('UPDATE analytics.sites SET retention_days=1')
  await env.db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE analytics_maintenance; SELECT analytics.compact(50)')
  })
  expect(await load()).toEqual(before)
})
