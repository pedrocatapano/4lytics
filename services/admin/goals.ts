import { Hono } from 'hono'
import { z } from 'zod'
import { asAdmin, type Transaction, type Sql } from './api.ts'

const step = z.string().regex(/^(page_view|section_view|contact_clicked|custom):[a-z][a-z0-9_]{0,47}$/)
const create = z.strictObject({
  name: z.string().trim().min(1).max(80),
  steps: z
    .array(step)
    .min(2)
    .max(5)
    .refine((steps) => new Set(steps).size === steps.length && steps.at(-1)?.startsWith('custom:') === true),
})
const uuid = z.uuidv4()
const audit = (sql: Sql, id: string, user: string, goal: string, action: string) =>
  sql('INSERT INTO analytics.site_audit(site_id,actor_id,goal_id,action) VALUES ($1,$2,$3,$4)', [
    id,
    user,
    goal,
    action,
  ])
const own = async (sql: Sql, id: string) =>
  (await sql('SELECT 1 FROM analytics.owned_sites() AS t(id) WHERE id=$1', [id])).rows.length > 0

export function goalsApi(tx: Transaction) {
  const route = new Hono<{ Variables: { user: string } }>()
  route.get('/sites/:id/goals', async (c) => {
    const id = c.req.param('id')
    const days = Number(c.req.query('days') ?? 7)
    if (!uuid.safeParse(id).success || ![1, 7, 14, 30].includes(days))
      return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const site = await sql('SELECT retention_days FROM analytics.sites WHERE id=$1', [id])
      if (!site.rows.length) return null
      const effective = Math.min(days, Number(site.rows[0].retention_days))
      const goals = await sql(
        `SELECT id,name,steps,archived FROM analytics.goals
      WHERE site_id=$1 ORDER BY archived,created_at DESC,id`,
        [id],
      )
      const groups = await sql(
        `SELECT r.goal_id AS goal, r.stage, v.device,v.source,
     count(*)::int AS total,count(r.confirmed_at)::int AS confirmed,
     count(*) FILTER (WHERE v.started_at<=now()-interval '24 hours')::int AS closed
     FROM analytics.goal_runs r JOIN analytics.visits v ON v.site_id=r.site_id AND v.id=r.visit_id
     WHERE r.site_id=$1 AND v.started_at >= (((now() AT TIME ZONE 'UTC')::date - ($2::int-1))::timestamp AT TIME ZONE 'UTC')
       AND v.started_at<=now()
     GROUP BY 1,2,3,4`,
        [id, effective],
      )
      return { siteId: id, days: effective, goals: goals.rows, groups: groups.rows }
    })
    return result ? c.json(result) : c.json({ error: 'not_found' }, 404)
  })
  route.post('/sites/:id/goals', async (c) => {
    const id = c.req.param('id'),
      user = c.get('user')
    const body = create.safeParse(await c.req.json().catch(() => null))
    if (!uuid.safeParse(id).success || !body.success) return c.json({ error: 'invalid_goal' }, 400)
    const { name, steps } = body.data
    const result = await asAdmin(tx, user, async (sql) => {
      if (!(await own(sql, id))) return null
      await sql('SELECT pg_advisory_xact_lock(1017,hashtext($1))', [id])
      const catalog = await sql(
        `SELECT kind||':'||dimension AS key FROM analytics.catalog WHERE site_id=$1 AND enabled`,
        [id],
      )
      if (!steps.every((token) => catalog.rows.some((r) => r.key === token))) return 'invalid'
      const goal = crypto.randomUUID()
      const saved = await sql(
        `INSERT INTO analytics.goals (site_id,id,name,steps)
      SELECT $1,$2,$3,$4::text[] WHERE (SELECT count(*) FROM analytics.goals WHERE site_id=$1 AND NOT archived)<10
      ON CONFLICT DO NOTHING RETURNING id`,
        [id, goal, name, steps],
      )
      if (!saved.rows.length) return 'conflict'
      await audit(sql, id, user, goal, 'goal_created')
      return { id: goal }
    })
    if (!result) return c.json({ error: 'forbidden' }, 403)
    if (result === 'invalid') return c.json({ error: 'invalid_goal' }, 400)
    if (result === 'conflict') return c.json({ error: 'duplicate_or_limit' }, 409)
    return c.json(result, 201)
  })
  route.post('/sites/:id/goals/:goal/:action', async (c) => {
    const { id, goal, action } = c.req.param(),
      user = c.get('user')
    if (
      !uuid.safeParse(id).success ||
      !uuid.safeParse(goal).success ||
      !['confirm', 'archive'].includes(action)
    )
      return c.json({ error: 'invalid_goal' }, 400)
    const body = await c.req.json().catch(() => null)
    const verified = z.strictObject({ receipt: uuid }).safeParse(body)
    if (action === 'confirm' ? !verified.success : !z.strictObject({}).safeParse(body).success)
      return c.json({ error: 'invalid_action' }, 400)
    const result = await asAdmin(tx, user, async (sql) => {
      if (!(await own(sql, id))) return null
      if (!verified.success) {
        const updated = await sql(
          `UPDATE analytics.goals SET archived=true WHERE site_id=$1 AND id=$2 AND NOT archived RETURNING id`,
          [id, goal],
        )
        if (!updated.rows.length) return false
        await audit(sql, id, user, goal, 'goal_archived')
        return true
      }
      const params = [id, goal, verified.data.receipt]
      const updated = await sql(
        `UPDATE analytics.goal_runs r SET confirmed_at=now()
      FROM analytics.visits v JOIN analytics.sites s ON s.id=v.site_id
      WHERE r.site_id=$1 AND r.goal_id=$2 AND r.receipt=$3 AND r.confirmed_at IS NULL
       AND v.site_id=r.site_id AND v.id=r.visit_id AND v.started_at>=now()-s.retention_days*interval '1 day'
      RETURNING r.goal_id`,
        params,
      )
      if (updated.rows.length) {
        await audit(sql, id, user, goal, 'goal_confirmed')
        return true
      }
      const already = await sql(
        'SELECT 1 FROM analytics.goal_runs WHERE site_id=$1 AND goal_id=$2 AND receipt=$3 AND confirmed_at IS NOT NULL',
        params,
      )
      return already.rows.length > 0
    })
    if (result === null) return c.json({ error: 'forbidden' }, 403)
    return result ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404)
  })
  return route
}
