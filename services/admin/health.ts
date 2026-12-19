import type { Sql } from './api.ts'
import type { Check, StorageReport } from '../../packages/contracts/health.ts'

// O destino é fixado na inicialização. Nunca aceitar URLs fornecidas pelos sites.
export type CollectorProbe = (signal: AbortSignal) => Promise<Response>
export async function checkCollector(probe?: CollectorProbe): Promise<Check> {
  if (!probe) return { status: 'unconfigured' }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = performance.now()
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('timeout'))
      }, 2000)
    })
    const read = async () => {
      const res = await probe(controller.signal)
      if (res.status !== 200 || res.redirected) return false
      const data = (await res.json()) as { status?: string }
      return data?.status === 'alive'
    }
    if (await Promise.race([read(), timedOut]))
      return { status: 'ok', ms: Math.max(0, Math.round(performance.now() - start)) }
    return { status: 'failed' }
  } catch {
    return { status: controller.signal.aborted ? 'timeout' : 'failed' }
  } finally {
    clearTimeout(timer)
  }
}

// Identificadores e expressões internos. O filtro de site é parametrizado e a consulta usa RLS.
const sources = [
  ['events', 'received_at', '1'],
  ['daily_counts', null, 'total'],
  ['visits', 'started_at', '0'],
  ['visit_counts', null, '0'],
  ['web_samples', 'received_at', '0'],
  ['goals', null, '0'],
  ['goal_runs', null, '0'],
  ['campaigns', null, '0'],
  ['access_records', null, '0'],
] as const
const limit = 50000
const usageSql = sources
  .map(
    ([table, time, events]) => `
 SELECT '${table}' AS category, count(*)::int AS rows,
  coalesce(sum(bytes),0)::float8 AS bytes,coalesce(sum(events),0)::float8 AS events,
  count(*) FILTER(WHERE expired)::int AS expired, count(*) >= ${limit} AS partial
 FROM (
  SELECT pg_column_size(t) AS bytes, ${events} AS events,
    ${time ? 't.' + time + " < now() - $2::int * interval '24 hours'" : 'false'} AS expired
  FROM analytics.${table} t WHERE site_id=$1 LIMIT ${limit}
 ) measured`,
  )
  .join(' UNION ALL ')

export async function readStorage(sql: Sql, siteId: string): Promise<StorageReport | null> {
  const access = await sql(
    'SELECT retention_days, id IN (SELECT analytics.owned_sites()) AS owner FROM analytics.sites WHERE id=$1',
    [siteId],
  )
  if (!access.rows.length) return null
  const retention = Number(access.rows[0].retention_days)
  const result = await sql(usageSql, [siteId, retention])
  const groups = result.rows as StorageReport['groups']
  return {
    siteId,
    retention,
    limit,
    groups: access.rows[0].owner ? groups : groups.filter((g) => g.category !== 'access_records'),
  }
}
