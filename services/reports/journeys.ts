// As métricas de sessão usam a data de entrada. A contagem histórica de eventos
// continua independente e inclui períodos já compactados.
export const journeysSummary = `
WITH bounds AS (
  SELECT least(retention_days,$2::int) AS days FROM analytics.sites WHERE id=$1
), visits AS MATERIALIZED (
  SELECT v.id,v.views,v.journey AS j,
    ended_at IS NOT NULL OR coalesce(last_activity_at,started_at)<=now()-interval '30 minutes'
      OR started_at<=now()-interval '24 hours' AS closed,
    started_at<=now()-interval '24 hours' AS expired
  FROM analytics.visits v CROSS JOIN bounds
  WHERE v.site_id=$1 AND v.views>0 AND v.started_at BETWEEN
    (((now() AT TIME ZONE 'UTC')::date-(bounds.days-1))::timestamp AT TIME ZONE 'UTC') AND now()
), goals AS (
  SELECT r.visit_id,bool_or(r.receipt IS NOT NULL) AS reported,
         bool_or(r.confirmed_at IS NOT NULL) AS confirmed
  FROM analytics.goal_runs r JOIN visits v ON v.id=r.visit_id
  WHERE r.site_id=$1 AND v.expired AND v.j IS NOT NULL
  GROUP BY r.visit_id
), pages AS (
  SELECT x.page,count(*)::int AS sessions,sum(x.seconds)::float8 AS seconds,
    count(*) FILTER (WHERE v.j->>'first'=x.page)::int AS entries,
    count(*) FILTER (WHERE v.closed)::int AS closed,
    count(*) FILTER (WHERE v.closed AND v.j->>'last'=x.page)::int AS exits,
    count(*) FILTER (WHERE v.closed AND v.j->>'first'=x.page)::int AS landed,
    count(*) FILTER (WHERE v.closed AND v.views=1 AND v.j->>'first'=x.page)::int AS single,
    count(g.visit_id) FILTER (WHERE v.j->>'last'=x.page)::int AS attempts,
    count(*) FILTER (WHERE v.j->>'last'=x.page AND NOT g.reported)::int AS lost,
    count(*) FILTER (WHERE v.j->>'last'=x.page AND g.reported AND NOT g.confirmed)::int AS pending
  FROM visits v
  LEFT JOIN goals g ON g.visit_id=v.id
  CROSS JOIN LATERAL jsonb_to_recordset(v.j->'pages') AS x(page text,seconds int)
  GROUP BY x.page
), sections AS (
  SELECT x.page,x.section,count(*)::int AS sessions,sum(x.seconds)::float8 AS seconds
  FROM visits v
  CROSS JOIN LATERAL jsonb_to_recordset(v.j->'sections') AS x(page text,section text,seconds int)
  GROUP BY x.page,x.section
)
SELECT days,
  (SELECT count(*)::int FROM visits) AS total,
  (SELECT count(j)::int FROM visits) AS measured,
  (SELECT count(j)::int FROM visits WHERE closed) AS closed,
  (SELECT count(j)::int FROM visits WHERE j->>'first' IS NULL) AS unnamed,
  (SELECT count(j)::int FROM visits WHERE closed AND j->>'last' IS NULL) AS "unknownExits",
  (SELECT count(j)::int FROM visits WHERE (j->>'limited')::boolean) AS limited,
  coalesce((SELECT json_agg(p ORDER BY p.entries DESC,p.sessions DESC,p.page) FROM pages p),'[]') AS pages,
  coalesce((SELECT json_agg(s ORDER BY s.seconds DESC,s.page,s.section) FROM sections s),'[]') AS sections
FROM bounds
`
