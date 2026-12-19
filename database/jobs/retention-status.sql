-- Somente leitura. Execute como responsável pelo agendamento no SQL Editor.
WITH last_job AS (
  SELECT j.active, j.schedule, r.status, r.start_time, r.end_time
  FROM cron.job j LEFT JOIN LATERAL (
    SELECT status, start_time, end_time FROM cron.job_run_details
    WHERE jobid = j.jobid ORDER BY runid DESC LIMIT 1
  ) r ON true
  WHERE j.jobname = 'analytics-retention-v1' AND j.username = current_user
), limits AS (
  SELECT id, now() - retention_days * interval '24 hours' AS cutoff
  FROM analytics.sites
)
SELECT CASE
    WHEN j.active IS NULL THEN 'ausente'
    WHEN NOT j.active THEN 'desativado'
    WHEN j.status IS NULL THEN 'sem histórico'
    WHEN j.status = 'failed' THEN 'falha'
    WHEN j.start_time < now() - interval '30 minutes' THEN 'atraso'
    WHEN j.status <> 'succeeded' THEN 'em execução'
    ELSE 'ok'
  END AS estado, j.schedule, j.start_time, j.end_time,
  EXISTS (SELECT 1 FROM analytics.events e JOIN limits l ON e.site_id=l.id WHERE e.received_at<l.cutoff) AS eventos_vencidos,
  EXISTS (SELECT 1 FROM analytics.visits v JOIN limits l ON v.site_id=l.id WHERE v.started_at<l.cutoff) AS sessoes_vencidas,
  EXISTS (SELECT 1 FROM analytics.web_samples w JOIN limits l ON w.site_id=l.id WHERE w.received_at<l.cutoff) AS amostras_vencidas
FROM (VALUES (1)) AS base(n) LEFT JOIN last_job j ON true;
