import {accessApi} from './access.ts'
import type {AddressVault} from '../address.ts'
import { journeysSummary } from '../reports/journeys.ts'
import { campaignsApi } from './campaigns.ts'
import { goalsApi } from './goals.ts'
import { periods } from '../../packages/contracts/comparison.ts'
import { comparisonSql } from '../reports/comparison.ts'
import { navigationSummary } from '../reports/navigation.ts'
import { checkCollector, readStorage, type CollectorProbe } from './health.ts'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { dailySummary } from '../reports/summary.ts'
import type { Authenticate } from './auth.ts'

export type Sql = (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
export type Transaction = <T>(run: (sql: Sql) => Promise<T>) => Promise<T>

const origin = z
  .string()
  .trim()
  .max(255)
  .refine((value) => {
    try {
      const u = new URL(value)
      return (
        u.origin === value &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
      )
    } catch {
      return false
    }
  })
const dimension = z.strictObject({
  kind: z.enum(['page_view', 'section_view', 'contact_clicked', 'custom']),
  dimension: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
})
const settings = z.strictObject({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  retentionDays: z.number().int().min(1).max(30),
  origins: z
    .array(origin)
    .min(1)
    .max(10)
    .refine((items) => new Set(items).size === items.length),
  catalog: z
    .array(dimension)
    .max(50)
    .refine((items) => new Set(items.map((item) => item.kind + '/' + item.dimension)).size === items.length),
})
const create = settings.extend({ workspace: z.uuid() })
const siteId = z.uuidv4()

export function asAdmin<T>(tx: Transaction, user: string, run: (sql: Sql) => Promise<T>) {
  return tx(async (sql) => {
    await sql('SET LOCAL ROLE analytics_admin')
    await sql("SELECT set_config('analytics.user_id', $1, true)", [user])
    return run(sql)
  })
}

async function configure(sql: Sql, id: string, input: z.infer<typeof settings>) {
  await sql('DELETE FROM analytics.origins WHERE site_id=$1', [id])
  await sql('INSERT INTO analytics.origins SELECT $1, unnest($2::text[])', [id, input.origins])
  // Desativar mantém as referências dos eventos que já foram coletados.
  await sql('UPDATE analytics.catalog SET enabled=false WHERE site_id=$1 AND enabled', [id])
  if (input.catalog.length) {
    await sql(
      `INSERT INTO analytics.catalog(site_id, kind, dimension)
      SELECT $1, kind, dimension FROM jsonb_to_recordset($2) AS e(kind text, dimension text)
      ON CONFLICT (site_id, kind, dimension) DO UPDATE SET enabled=true`,
      [id, JSON.stringify(input.catalog)],
    )
  }
}

export function adminApi(authenticate: Authenticate, tx: Transaction, probe?: CollectorProbe, vault?: AddressVault) {
  const api = new Hono<{ Variables: { user: string } }>()
  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    const user = await authenticate(c.req.raw)
    if (!user) return c.json({ error: 'unauthorized' }, 401)
    c.set('user', user)
    if (c.req.method !== 'GET' && c.req.header('Content-Type')?.split(';')[0] !== 'application/json')
      return c.json({ error: 'json_required' }, 415)
    await next()
  })
  api.use('*', bodyLimit({ maxSize: 16384, onError: (c) => c.json({ error: 'too_large' }, 413) }))

  api.get('/health', (c) => c.json({ status: 'alive' }))
  api.get('/sites/:id/health', async (c) => {
    const id = c.req.param('id')
    if (!siteId.safeParse(id).success) return c.json({ error: 'invalid_filter' }, 400)
    const start = performance.now()
    let allowed: boolean
    try {
      allowed = await asAdmin(tx, c.get('user'), async (sql) => {
        const result = await sql('SELECT 1 FROM analytics.sites WHERE id=$1', [id])
        return result.rows.length > 0
      })
    } catch {
      // Sem confirmação do vínculo, não consultar o coletor nem expor dados do site.
      return c.json({ siteId: id, database: { status: 'failed' }, collector: { status: 'unknown' } })
    }
    if (!allowed) return c.json({ error: 'not_found' }, 404)
    const ms = Math.max(0, Math.round(performance.now() - start))
    return c.json({ siteId: id, database: { status: 'ok', ms }, collector: await checkCollector(probe) })
  })
  // Consulta sem efeitos colaterais. O recibo fica no corpo, fora da URL e dos relatórios.
  api.post('/sites/:id/installation', async (c) => {
    const id = c.req.param('id')
    const body = z
      .strictObject({ receipt: z.uuidv4().optional() })
      .safeParse(await c.req.json().catch(() => null))
    if (!siteId.safeParse(id).success || !body.success) return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const { rows } = await sql(
        `
       SELECT s.enabled,
         EXISTS(SELECT 1 FROM analytics.origins WHERE site_id=s.id) AS configured,
         (SELECT max(received_at) FROM analytics.events
          WHERE site_id=s.id AND received_at BETWEEN now()-interval '24 hours' AND now()) AS latest,
         CASE WHEN $2::uuid IS NOT NULL THEN EXISTS (
           SELECT 1 FROM analytics.events
           WHERE site_id=s.id AND id=$2::uuid AND kind='page_view'
             AND received_at BETWEEN now()-interval '15 minutes' AND now()
         ) END AS matched
       FROM analytics.sites s WHERE s.id=$1`,
        [id, body.data.receipt ?? null],
      )
      return rows.length ? { siteId: id, ...rows[0] } : null
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })

  api.get('/sites/:id/storage', async (c) => {
    const id = c.req.param('id')
    if (!siteId.safeParse(id).success) return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), (sql) => readStorage(sql, id))
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })

  api.get('/context', async (c) => {
    const data = await asAdmin(tx, c.get('user'), async (sql) => {
      const workspaces = await sql(`SELECT w.id, w.name, m.access_level AS role
        FROM analytics.workspaces w JOIN analytics.memberships m ON w.id=m.workspace_id
        ORDER BY w.name, w.id`)
      const sites =
        await sql(`SELECT id, name, workspace_id AS workspace, enabled, retention_days AS "retentionDays",
        ARRAY(SELECT origin FROM analytics.origins WHERE site_id=s.id ORDER BY origin) AS origins,
        coalesce((SELECT json_agg(json_build_object('kind',kind,'dimension',dimension) ORDER BY kind,dimension)
          FROM analytics.catalog WHERE site_id=s.id AND enabled),'[]') AS catalog
        FROM analytics.sites s ORDER BY name, id`)
      return { workspaces: workspaces.rows, sites: sites.rows }
    })
    return c.json(data)
  })

  api.post('/sites', async (c) => {
    const result = create.safeParse(await c.req.json().catch(() => null))
    if (!result.success) return c.json({ error: 'invalid_settings' }, 400)
    const input = result.data
    const user = c.get('user')
    const id = await asAdmin(tx, user, async (sql) => {
      const owner = await sql(
        "SELECT 1 FROM analytics.memberships WHERE workspace_id=$1 AND access_level='owner'",
        [input.workspace],
      )
      if (!owner.rows.length) return null
      const id = crypto.randomUUID()
      await sql(
        'INSERT INTO analytics.sites(id,workspace_id,name,enabled,retention_days) VALUES($1,$2,$3,$4,$5)',
        [id, input.workspace, input.name, input.enabled, input.retentionDays],
      )
      await configure(sql, id, input)
      await sql("INSERT INTO analytics.site_audit(site_id,actor_id,action) VALUES($1,$2,'created')", [
        id,
        user,
      ])
      return id
    })
    return id ? c.json({ id }, 201) : c.json({ error: 'forbidden' }, 403)
  })

  api.put('/sites/:id', async (c) => {
    const id = c.req.param('id')
    const result = settings.safeParse(await c.req.json().catch(() => null))
    if (!siteId.safeParse(id).success || !result.success) return c.json({ error: 'invalid_settings' }, 400)
    const input = result.data
    const user = c.get('user')
    const changed = await asAdmin(tx, user, async (sql) => {
      const updated = await sql(
        `UPDATE analytics.sites SET name=$2,enabled=$3,retention_days=$4
        WHERE id=$1 RETURNING id`,
        [id, input.name, input.enabled, input.retentionDays],
      )
      if (!updated.rows.length) return false
      await configure(sql, id, input)
      await sql("INSERT INTO analytics.site_audit(site_id,actor_id,action) VALUES($1,$2,'updated')", [
        id,
        user,
      ])
      return true
    })
    return changed ? c.json({ id }) : c.json({ error: 'forbidden' }, 403)
  })

  api.get('/sites/:id/comparison', async (c) => {
    const id = c.req.param('id')
    const query = z
      .strictObject({
        days: z
          .string()
          .regex(/^[1-9][0-9]?$/)
          .default('14'),
        end: z.string().length(10).optional(),
        previousEnd: z.string().length(10).optional(),
      })
      .safeParse(c.req.query())
    if (!siteId.safeParse(id).success || !query.success) return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const access = await sql(
        `SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today
         FROM analytics.sites WHERE id=$1`,
        [id],
      )
      if (!access.rows.length) return null
      const range = periods(
        String(access.rows[0].today),
        Number(query.data.days),
        query.data.end,
        query.data.previousEnd,
      )
      if (!range) return { error: 'invalid_filter' }
      const { rows } = await sql(comparisonSql, [
        id,
        range.start,
        range.end,
        range.previousStart,
        range.previousEnd,
      ])
      return { siteId: id, ...range, rows }
    })
    if (!result) return c.json({ error: 'not_found' }, 404)
    if ('error' in result) return c.json(result, 400)
    return c.json(result)
  })

  api.get('/sites/:id/summary', async (c) => {
    const id = c.req.param('id')
    const days = Number(c.req.query('days') ?? '7')
    if (!siteId.safeParse(id).success || ![7, 14, 30, 90].includes(days))
      return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const access = await sql(
        `SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today
        FROM analytics.sites WHERE id=$1`,
        [id],
      )
      if (!access.rows.length) return null
      const counts = await sql(
        `SELECT * FROM (${dailySummary}) d
        WHERE day::date BETWEEN (now() AT TIME ZONE 'UTC')::date - ($2::int - 1)
        AND (now() AT TIME ZONE 'UTC')::date`,
        [id, days],
      )
      return { siteId: id, today: access.rows[0].today, rows: counts.rows }
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })

  api.get('/sites/:id/navigation', async (c) => {
    const id = c.req.param('id')
    const days = Number(c.req.query('days') ?? '14')
    if (!siteId.safeParse(id).success || ![7, 14, 30, 90].includes(days))
      return c.json({ error: 'invalid_filter' }, 400)
    const report = await asAdmin(tx, c.get('user'), async (sql) => {
      const access = await sql('SELECT 1 FROM analytics.sites WHERE id=$1', [id])
      if (!access.rows.length) return null
      const { rows } = await sql(navigationSummary, [id, days])
      if (c.req.query('journey') === '1') {
        const result = await sql(journeysSummary, [id, days])
        return { siteId: id, days, rows, journey: result.rows[0] }
      }
      return { siteId: id, days, rows }
    })
    return report ? c.json(report) : c.json({ error: 'not_found' }, 404)
  })

  api.get('/sites/:id/behavior', async (c) => {
    const id = c.req.param('id')
    const days = Number(c.req.query('days') ?? '7')
    if (!siteId.safeParse(id).success || ![7, 14, 30, 90].includes(days))
      return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const access = await sql('SELECT 1 FROM analytics.sites WHERE id=$1', [id])
      if (!access.rows.length) return null
      const { rows } = await sql(
        `
        SELECT device,source,depth,sum(sessions)::float8 AS sessions,
          sum(active_seconds)::float8 AS active,sum(engaged)::float8 AS engaged,
          sum(contacts)::float8 AS contacts
        FROM analytics.visit_totals
        WHERE site_id=$1 AND day BETWEEN (now() AT TIME ZONE 'UTC')::date - ($2::int - 1)
          AND (now() AT TIME ZONE 'UTC')::date
        GROUP BY device,source,depth`,
        [id, days],
      )
      return { siteId: id, rows }
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })
  api.get('/sites/:id/performance', async (c) => {
    const id = c.req.param('id')
    const days = Number(c.req.query('days') ?? '7')
    const device = c.req.query('device') ?? 'all'
    if (
      !siteId.safeParse(id).success ||
      ![1, 7, 14, 30].includes(days) ||
      !['all', 'mobile', 'tablet', 'desktop'].includes(device)
    )
      return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const access = await sql('SELECT retention_days FROM analytics.sites WHERE id=$1', [id])
      if (!access.rows.length) return null
      const retention = Number(access.rows[0].retention_days)
      const { rows } = await sql(
        `
        SELECT to_char(day,'YYYY-MM-DD') AS day, count(*)::int AS samples,
          count(*) FILTER(WHERE scripts + rejections + failures > 0)::int AS affected,
          sum(scripts)::float8 AS scripts, sum(rejections)::float8 AS rejections, sum(failures)::float8 AS failures,
          sum(tasks)::float8 AS tasks, count(tasks)::int AS "taskSamples",
          sum(resources)::float8 AS resources, sum(resource_ms)::float8 AS "resourceMs",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY lcp) AS lcp, count(lcp)::int AS "lcpN",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY inp) AS inp, count(inp)::int AS "inpN",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY cls) AS cls, count(cls)::int AS "clsN",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY fcp) AS fcp, count(fcp)::int AS "fcpN",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY ttfb) AS ttfb, count(ttfb)::int AS "ttfbN",
          percentile_disc(0.75) WITHIN GROUP (ORDER BY load_ms) AS load, count(load_ms)::int AS "loadN"
        FROM (
          SELECT (received_at AT TIME ZONE 'UTC')::date AS day, *
          FROM analytics.web_samples WHERE site_id=$1 AND ($3='all' OR device=$3)
            AND received_at >= (((now() AT TIME ZONE 'UTC')::date - ($2::int-1))::timestamp AT TIME ZONE 'UTC')
        ) w GROUP BY GROUPING SETS ((day),()) ORDER BY day NULLS FIRST`,
        [id, Math.min(days, retention), device],
      )
      return { siteId: id, retention, device, total: rows[0], daily: rows.slice(1) }
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })
  api.route('/', accessApi(tx, vault))
  api.route('/', campaignsApi(tx))
  api.route('/', goalsApi(tx))
  api.onError((_, c) => c.json({ error: 'unavailable' }, 503))
  return api
}
