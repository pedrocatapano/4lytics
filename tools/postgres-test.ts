import assert from 'node:assert/strict'
import { Client } from 'pg'
import { initializeFixture, site, viewer, workspace, origin } from './fixture.ts'
import { storage } from '../services/collector/storage.ts'
import { createCollector } from '../services/collector/app.ts'
import { adminApi, type Transaction } from '../services/admin/api.ts'
import { dailySummary } from '../services/reports/summary.ts'
import { addressVault } from '../services/address.ts'
import type { AccessReport } from '../packages/contracts/access.ts'

// Este teste cria papéis e esquemas. Só aceita o cluster local descartável
// explicitamente indicado e não lê DATABASE_URL ou uma conexão de produção.
const port = Number(process.env.TEST_PG_PORT)
const password = process.env.TEST_PG_PASSWORD
if (!password || !(port > 1024 && port <= 65535)) throw new Error('Configure o PostgreSQL local de teste.')
function connection() {
  return new Client({
    host: '127.0.0.1',
    port,
    database: 'postgres',
    user: 'postgres',
    password,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    ssl: false,
  })
}

const main = connection()
const second = connection()
try {
  await main.connect()
  await second.connect()
  const state = await main.query(`
    SELECT current_setting('server_version') AS version,
      to_regnamespace('analytics') IS NULL
      AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname LIKE 'analytics_%') AS fresh`)
  assert.equal(state.rows[0].fresh, true, 'Exige cluster descartável sem roles ou schema da plataforma.')
  await initializeFixture((sql) => main.query(sql))
  const vault = addressVault('ab'.repeat(32))
  const network = { ip: '192.0.2.42', city: 'Santos', region: 'SP', country: 'BR' }
  const collector = (db: Client) =>
    createCollector(
      storage((sql, params) => db.query(sql, params)),
      { vault, peer: () => network },
    )
  const first = collector(main)
  const other = collector(second)
  await main.query('SET ROLE analytics_collector')
  await second.query('SET ROLE analytics_collector')
  await assert.rejects(main.query('SELECT * FROM analytics.events'), { code: '42501' })

  const send = (api: typeof first, id = crypto.randomUUID()) =>
    api.request('/v1/sites/' + site + '/events', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [{ type: 'page_view', id }] }),
    })
  const id = crypto.randomUUID()
  const concurrent = await Promise.all([send(first, id), send(other, id)])
  const results = await Promise.all(
    concurrent.map(async (r) => {
      assert.equal(r.status, 200)
      return ((await r.json()) as { inserted: number }).inserted
    }),
  )
  assert.deepEqual(results.sort(), [0, 1])

  await main.query('RESET ROLE')
  await main.query(`UPDATE analytics.events SET received_at = now() - interval '40 days'`)
  await main.query(
    `INSERT INTO analytics.events (site_id,id,received_at,kind)
    VALUES ($1,gen_random_uuid(),now()-interval '40 days','page_view')`,
    [site],
  )
  await main.query('SET ROLE analytics_maintenance')
  await second.query('RESET ROLE')
  await second.query('SET ROLE analytics_maintenance')
  const compact = (db: Client) => db.query('SELECT analytics.compact(1) AS n').then((r) => r.rows[0].n)
  assert.deepEqual(await Promise.all([compact(main), compact(second)]), [1, 1])
  assert.equal(await compact(main), 0)
  await second.query('RESET ROLE')
  await second.query('SET ROLE analytics_collector')
  await main.query('RESET ROLE')
  await main.query('SET ROLE analytics_reader')
  const summary = () => main.query(dailySummary, [site]).then((result) => result.rows)
  assert.deepEqual(await summary(), [])
  await main.query('BEGIN')
  await main.query("SELECT set_config('analytics.user_id', $1, true)", [viewer])
  assert.equal(
    (await summary()).reduce((sum, row) => sum + row.total, 0),
    2,
  )
  await main.query('COMMIT')
  assert.deepEqual(await summary(), [])
  await main.query('RESET ROLE')
  // Janela controlada para a virada do minuto não separar as tentativas.
  await main.query('UPDATE analytics.sites SET batches_per_minute=2')
  await main.query("UPDATE analytics.ingest_budget SET minute_start=now()+interval '2 minutes', batches=1")
  await main.query('SET ROLE analytics_collector')
  const statuses = await Promise.all([send(first), send(other)])
  assert.deepEqual(statuses.map((r) => r.status).sort(), [200, 429])
  await main.query('RESET ROLE')
  const owner = crypto.randomUUID()
  await main.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
  const runAdmin: Transaction = async (run) => {
    await main.query('BEGIN')
    try {
      const value = await run((sql, args) => main.query(sql, args))
      await main.query('COMMIT')
      return value
    } catch (error) {
      await main.query('ROLLBACK')
      throw error
    }
  }
  const admin = (user: string) => adminApi(async () => user, runAdmin, undefined, vault)
  const otherWorkspace = crypto.randomUUID()
  const otherOwner = crypto.randomUUID()
  await main.query("INSERT INTO analytics.workspaces VALUES ($1,'Segundo espaço')", [otherWorkspace])
  await main.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [otherWorkspace, otherOwner])
  const settings = {
    name: 'Nativo',
    origins: ['https://app.example'],
    enabled: true,
    retentionDays: 7,
    catalog: [
      { kind: 'custom', dimension: 'new_order' },
      { kind: 'page_view', dimension: 'inicio' },
      { kind: 'page_view', dimension: 'produto' },
      { kind: 'section_view', dimension: 'pricing' },
    ],
  }
  const json = (body: unknown, method = 'POST') => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const created = await admin(owner).request('/sites', json({ ...settings, workspace }))
  assert.equal(created.status, 201)
  const record = (await created.json()) as { id: string }
  const sessionId = crypto.randomUUID()
  for (const active of [5, 22, 3]) {
    const receipt = await other.request('/v1/sites/' + record.id + '/events', {
      method: 'POST',
      headers: { Origin: settings.origins[0], 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [],
        visit: {
          id: sessionId,
          active,
          views: 1,
          clicks: 1,
          contact: false,
          depth: 50,
          device: 'mobile',
          source: 'direct',
        },
      }),
    })
    assert.equal(receipt.status, 200)
  }
  const behavior = async () =>
    (await admin(viewer).request('/sites/' + record.id + '/behavior?days=30')).json()
  const totals = {
    siteId: record.id,
    rows: [
      { device: 'mobile', source: 'direct', active: 22, contacts: 0, sessions: 1, depth: 50, engaged: 1 },
    ],
  }
  assert.deepEqual(await behavior(), totals)
  assert.equal((await admin(crypto.randomUUID()).request('/sites/' + record.id + '/behavior')).status, 404)
  await main.query(
    "UPDATE analytics.visits SET started_at=now()-interval '20 minutes',last_activity_at=now()-interval '10 minutes'",
  )
  const resume = await other.request('/v1/sites/' + record.id + '/events', {
    method: 'POST',
    headers: { Origin: settings.origins[0], 'Content-Type': 'application/json' },
    body: JSON.stringify({
      events: [],
      visit: {
        id: sessionId,
        device: 'mobile',
        source: 'direct',
        active: 22,
        views: 2,
        clicks: 2,
        ended: true,
        depth: 50,
        contact: false,
      },
    }),
  })
  assert.equal(resume.status, 200)
  const progress = await main.query(
    "SELECT views, last_activity_at > now()-interval '5 minutes' AS refreshed FROM analytics.visits WHERE id=$1",
    [sessionId],
  )
  assert.deepEqual(progress.rows, [{ views: 2, refreshed: true }])
  const accessPath = '/sites/' + record.id + '/access'
  const access = (user: string, region = 'BR-SP') =>
    admin(user).request(accessPath, json({ ip: network.ip, days: 14, country: 'BR', region }))
  assert.equal((await access(viewer)).status, 403)
  assert.equal((await access(otherOwner)).status, 403)
  const visible = await access(owner)
  assert.equal(visible.status, 200)
  const log = (await visible.json()) as AccessReport
  assert.equal(log.total, 1)
  assert.equal(log.days, 7)
  assert.equal(log.rows[0].ip, network.ip)
  assert.equal(log.rows[0].active, 22)
  assert.equal(log.rows[0].clicks, 2)
  assert.ok(log.rows[0].ended)
  assert.equal(log.analysis?.regions?.[0]?.code, 'BR-SP')
  assert.equal(((await (await access(owner, 'BR-MG')).json()) as AccessReport).total, 0)
  assert.doesNotMatch(JSON.stringify(log), /sealed|lookup/)
  console.log('Acessos OK. IP, filtro regional, cliques, encerramento e isolamento entre espaços.')
  await main.query("UPDATE analytics.visits SET started_at=now()-interval '10 days'")
  await main.query('SET ROLE analytics_maintenance')
  assert.equal(await compact(main), 1)
  await main.query('RESET ROLE')
  assert.deepEqual(await behavior(), totals)
  assert.equal(
    (await main.query('SELECT 1 FROM analytics.access_records WHERE visit_id=$1', [sessionId])).rowCount,
    0,
  )
  console.log('Sessões OK. Atualização monotônica, leitura isolada e retenção.')
  const sample = {
    id: crypto.randomUUID(),
    device: 'mobile',
    lcp: 2190,
    inp: null,
    cls: 80,
    fcp: 550,
    load: 2350,
    ttfb: 225,
    tasks: null,
    resources: null,
    resourceMs: null,
    scripts: 0,
    failures: 0,
  }
  for (const revision of [1, 3, 2]) {
    const response = await other.request('/v1/sites/' + record.id + '/events', {
      ...json({ events: [], technical: { ...sample, revision, rejections: revision } }),
      headers: { Origin: settings.origins[0], 'Content-Type': 'application/json' },
    })
    assert.equal(response.status, 200)
  }
  const perf = '/sites/' + record.id + '/performance'
  const report = (await (await admin(viewer).request(perf)).json()) as {
    total: { samples: number; rejections: number }
  }
  assert.equal(report.total.samples, 1)
  assert.equal(report.total.rejections, 3)
  assert.equal((await admin(crypto.randomUUID()).request(perf)).status, 404)
  const checks = (await (await admin(viewer).request('/sites/' + record.id + '/health')).json()) as {
    database: { status: string }
  }
  assert.equal(checks.database.status, 'ok')
  const usagePath = '/sites/' + record.id + '/storage'
  const usage = (await (await admin(viewer).request(usagePath)).json()) as {
    groups: { category: string; bytes: number; rows: number }[]
  }
  const sampleSize = usage.groups.find((g) => g.category === 'web_samples')
  assert.equal(sampleSize?.rows, 1)
  assert.ok(sampleSize.bytes > 0)
  assert.equal((await admin(crypto.randomUUID()).request(usagePath)).status, 404)
  console.log('Infraestrutura OK. Leitura protegida e estimativa de armazenamento por site.')
  await main.query("UPDATE analytics.web_samples SET received_at=now()-interval '10 days'")
  await main.query('SET ROLE analytics_maintenance')
  assert.equal(await compact(main), 1)
  await main.query('RESET ROLE')
  console.log('Observabilidade OK. Revisões, isolamento e descarte.')
  const navigation = '/sites/' + record.id + '/navigation?days=30'
  const pages = async () => (await admin(viewer).request(navigation)).json()
  const signals = [
    { type: 'page_view', id: crypto.randomUUID(), page: 'produto', previous: 'inicio' },
    { type: 'section_view', id: crypto.randomUUID(), page: 'produto', section: 'pricing' },
  ]
  const submit = (events: object[]) =>
    other.request('/v1/sites/' + record.id + '/events', {
      method: 'POST',
      headers: { Origin: settings.origins[0], 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    })
  assert.equal((await submit([{ ...signals[0], previous: 'outra' }])).status, 400)
  assert.equal((await submit(signals)).status, 200)
  const snapshot = await pages()
  assert.deepEqual(snapshot, {
    siteId: record.id,
    days: 30,
    rows: [
      { kind: 'page_view', dimension: 'produto', context: 'inicio', total: 1 },
      { kind: 'section_view', dimension: 'pricing', context: 'produto', total: 1 },
    ],
  })
  await main.query("UPDATE analytics.events SET received_at=now()-interval '9 days' WHERE site_id=$1", [
    record.id,
  ])
  await main.query('SET ROLE analytics_maintenance')
  assert.equal(await compact(main), 1)
  await main.query('RESET ROLE')
  assert.deepEqual(await pages(), snapshot)
  await main.query('SET ROLE analytics_maintenance')
  assert.equal(await compact(main), 1)
  assert.equal(await compact(main), 0)
  await main.query('RESET ROLE')
  assert.deepEqual(await pages(), snapshot)
  console.log('Páginas OK. Catálogo, transições, seções e retenção.')
  const edit = json({ ...settings, enabled: false }, 'PUT')
  assert.equal((await admin(viewer).request('/sites/' + record.id, edit)).status, 403)
  assert.equal((await admin(owner).request('/sites/' + record.id, edit)).status, 200)
  assert.equal(
    (await main.query('SELECT * FROM analytics.site_audit WHERE site_id=$1', [record.id])).rowCount,
    2,
  )
  assert.equal((await admin(crypto.randomUUID()).request('/sites/' + record.id + '/summary')).status, 404)
  console.log('API administrativa OK. Criação, edição, auditoria e isolamento por papel.')
  console.log(
    'PostgreSQL',
    state.rows[0].version,
    'OK. Concorrência, permissões, isolamento, retenção e limite.',
  )
} finally {
  await Promise.allSettled([main.end(), second.end()])
}
