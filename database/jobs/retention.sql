-- Agenda exclusões recorrentes conforme o prazo de cada site. Requer pg_cron.
-- O agendador precisa de autorização para assumir analytics_maintenance.
SELECT cron.schedule(
    'analytics-retention-v1',
    '7,22,37,52 * * * *',
    $job$
    BEGIN;
    SET LOCAL ROLE analytics_maintenance;
    SELECT analytics.compact(5000);
    COMMIT;
    $job$
);
