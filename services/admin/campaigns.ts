import { Hono } from 'hono'
import { z } from 'zod'
import { asAdmin, type Transaction, type Sql } from './api.ts'
import { code, media, maxActive } from '../../packages/contracts/campaigns.ts'

const uuid = z.uuidv4()
const create = z.strictObject({
  campaign: z.string().regex(code),
  source: z.string().regex(code),
  medium: z.enum(Object.keys(media)),
})
const filter = z.strictObject({
  days: z.enum(['1', '7', '14', '30']).default('7'),
  goal: uuid.optional(),
})
const catalog = 'SELECT id,campaign,source,medium'
const audit = (sql: Sql, site: string, user: string, id: string, action: string) =>
  sql('INSERT INTO analytics.site_audit(site_id,actor_id,campaign_id,action) VALUES ($1,$2,$3,$4)', [
    site,
    user,
    id,
    action,
  ])

export function campaignsApi(tx: Transaction) {
  const route = new Hono<{ Variables: { user: string } }>()
  route.get('/sites/:id/campaigns/catalog', async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      if (!(await sql('SELECT 1 FROM analytics.sites WHERE id=$1', [id])).rows.length) return null
      return (
        await sql(
          catalog +
            ' FROM analytics.campaigns WHERE site_id=$1 AND NOT archived ORDER BY campaign,source,medium',
          [id],
        )
      ).rows
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })
  route.get('/sites/:id/campaigns', async (c) => {
    const id = c.req.param('id')
    const params = filter.safeParse(c.req.query())
    if (!uuid.safeParse(id).success || !params.success) return c.json({ error: 'invalid_filter' }, 400)
    const { days, goal } = params.data
    const report = await asAdmin(tx, c.get('user'), async (sql) => {
      const site = await sql('SELECT retention_days FROM analytics.sites WHERE id=$1', [id])
      if (!site.rows.length) return null
      const effective = Math.min(Number(days), Number(site.rows[0].retention_days))
      const goals = await sql(
        'SELECT id,name,archived FROM analytics.goals WHERE site_id=$1 ORDER BY archived,name,id',
        [id],
      )
      if (goal && !goals.rows.some((g) => g.id === goal)) return null
      const campaigns = await sql(
        catalog + ',archived FROM analytics.campaigns WHERE site_id=$1 ORDER BY archived,created_at DESC,id',
        [id],
      )
      // Agregar antes de contar evita duplicar sessões com várias metas.
      const groups = await sql(
        `
        SELECT v.campaign_id AS campaign, CASE WHEN v.campaign_id IS NULL THEN v.source END AS source,
          count(*)::int AS sessions,count(*) FILTER (WHERE v.contact)::int AS contacts,
          count(r.visit_id)::int AS converted
        FROM analytics.visits v
        LEFT JOIN (
          SELECT DISTINCT visit_id FROM analytics.goal_runs
          WHERE site_id=$1 AND confirmed_at IS NOT NULL AND ($3::uuid IS NULL OR goal_id=$3)
        ) r ON r.visit_id=v.id
        WHERE v.site_id=$1 AND v.started_at BETWEEN
          (((now() AT TIME ZONE 'UTC')::date-($2::int-1))::timestamp AT TIME ZONE 'UTC') AND now()
        GROUP BY 1,2`,
        [id, effective, goal ?? null],
      )
      return {
        siteId: id,
        days: effective,
        goals: goals.rows,
        campaigns: campaigns.rows,
        groups: groups.rows,
      }
    })
    return report ? c.json(report) : c.json({ error: 'not_found' }, 404)
  })
  route.post('/sites/:id/campaigns', async (c) => {
    const id = c.req.param('id'),
      user = c.get('user')
    const input = create.safeParse(await c.req.json().catch(() => null))
    if (!uuid.safeParse(id).success || !input.success) return c.json({ error: 'invalid_campaign' }, 400)
    const { campaign, source, medium } = input.data
    const result = await asAdmin(tx, user, async (sql) => {
      if (!(await sql('SELECT 1 FROM analytics.owned_sites() as t(id) WHERE id=$1', [id])).rows.length)
        return null
      await sql('SELECT pg_advisory_xact_lock(1018,hashtext($1))', [id])
      const key = crypto.randomUUID()
      const created = await sql(
        `INSERT INTO analytics.campaigns(site_id,id,campaign,source,medium)
        SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM analytics.campaigns WHERE site_id=$1 AND NOT archived)<$6
        ON CONFLICT DO NOTHING RETURNING id`,
        [id, key, campaign, source, medium, maxActive],
      )
      if (!created.rows.length) return false
      await audit(sql, id, user, key, 'campaign_created')
      return { id: key }
    })
    if (result === null) return c.json({ error: 'forbidden' }, 403)
    return result ? c.json(result, 201) : c.json({ error: 'duplicate_or_limit' }, 409)
  })
  route.post('/sites/:id/campaigns/:key/archive', async (c) => {
    const { id, key } = c.req.param(),
      user = c.get('user')
    if (
      !uuid.safeParse(id).success ||
      !uuid.safeParse(key).success ||
      !z.strictObject({}).safeParse(await c.req.json().catch(() => null)).success
    )
      return c.json({ error: 'invalid_campaign' }, 400)
    const ok = await asAdmin(tx, user, async (sql) => {
      const updated = await sql(
        'UPDATE analytics.campaigns SET archived=true WHERE site_id=$1 AND id=$2 AND NOT archived RETURNING id',
        [id, key],
      )
      if (!updated.rows.length) return false
      await audit(sql, id, user, key, 'campaign_archived')
      return true
    })
    return ok ? c.json({ ok: true }) : c.json({ error: 'forbidden' }, 403)
  })
  return route
}
