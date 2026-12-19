// Os dois períodos usam o mesmo snapshot inclusive durante a consolidação.
// Reduz os eventos ao contexto necessário para a análise de tráfego.
export const comparisonSql = `
WITH windows(first_day,last_day) AS (
  VALUES ($2::date,$3::date), ($4::date,$5::date)
), events AS (
  SELECT (received_at AT TIME ZONE 'UTC')::date AS day,kind,dimension,count(*) AS n
  FROM analytics.events JOIN windows
    ON received_at >= (first_day::timestamp AT TIME ZONE 'UTC')
    AND received_at < ((last_day+1)::timestamp AT TIME ZONE 'UTC')
  WHERE site_id=$1
  GROUP BY 1,2,3
  UNION ALL
  SELECT day,kind,dimension,total
  FROM analytics.daily_counts JOIN windows ON day BETWEEN first_day AND last_day
  WHERE site_id=$1
), traffic AS (
  SELECT day,
    CASE kind WHEN 'page_view' THEN 'views' WHEN 'contact_clicked' THEN 'clicks' ELSE 'other' END AS kind,
    CASE WHEN kind IN ('page_view','contact_clicked') THEN dimension END AS dimension,
    n AS total,0::bigint AS engaged
  FROM events
  UNION ALL
  SELECT day,'sessions',source,sessions,engaged
  FROM analytics.visit_totals JOIN windows ON day BETWEEN first_day AND last_day
  WHERE site_id=$1
)
SELECT to_char(day,'YYYY-MM-DD') AS day,kind,dimension,sum(total)::float8 AS total,sum(engaged)::float8 AS engaged
FROM traffic GROUP BY 1,2,3 ORDER BY 1,2,3
`
