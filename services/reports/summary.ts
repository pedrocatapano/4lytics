// Ler detalhes e histórico na mesma instrução garante um único snapshot
// durante a consolidação. A conexão precisa estar no papel de leitura com RLS.
export const dailySummary = `
  WITH parts AS (
    SELECT (received_at AT TIME ZONE 'UTC')::date AS day, kind, dimension, count(*) AS total
    FROM analytics.events
    WHERE site_id = $1
      AND received_at >= (((now() AT TIME ZONE 'UTC')::date - 364)::timestamp AT TIME ZONE 'UTC')
    GROUP BY 1, 2, 3
    UNION ALL
    SELECT day, kind, dimension, total FROM analytics.daily_counts
    WHERE site_id = $1 AND day >= (now() AT TIME ZONE 'UTC')::date - 364
  )
  SELECT to_char(day, 'YYYY-MM-DD') AS day, kind, dimension, sum(total)::float8 AS total
  FROM parts GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3`
