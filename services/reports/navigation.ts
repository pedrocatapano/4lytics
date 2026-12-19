// O contexto é a página anterior para uma visualização e a página
// atual para uma seção. A mesma consulta lê detalhes e agregados.
export const navigationSummary = `
 WITH scope AS (
   SELECT (now() AT TIME ZONE 'UTC')::date AS today,
          (now() AT TIME ZONE 'UTC')::date - ($2::int-1) AS first_day
 ), parts AS (
   SELECT kind, dimension, context_page, count(*) AS n
   FROM analytics.events, scope
   WHERE site_id=$1 AND kind IN ('page_view','section_view')
     AND received_at >= (first_day::timestamp AT TIME ZONE 'UTC')
     AND received_at <= now()
   GROUP BY kind, dimension, context_page
   UNION ALL
   SELECT kind, dimension, context_page, total AS n
   FROM analytics.daily_counts, scope
   WHERE site_id=$1 AND kind IN ('page_view','section_view')
     AND day BETWEEN first_day AND today
 )
 SELECT kind, dimension, context_page AS context, sum(n)::float8 AS total
 FROM parts GROUP BY kind, dimension, context_page
 ORDER BY kind, dimension, context_page
`
