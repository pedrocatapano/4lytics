BEGIN;
CREATE TABLE analytics.daily_counts (
    site_id uuid NOT NULL REFERENCES analytics.sites ON DELETE CASCADE,
    day date NOT NULL,
    kind text NOT NULL,
    dimension text,
    total bigint NOT NULL CHECK (total > 0),
    UNIQUE NULLS NOT DISTINCT (site_id, day, kind, dimension)
);
ALTER TABLE analytics.daily_counts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.daily_counts TO analytics_reader;
CREATE POLICY member_counts ON analytics.daily_counts FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));

CREATE ROLE analytics_maintenance NOLOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA analytics TO analytics_maintenance;
GRANT SELECT ON analytics.sites TO analytics_maintenance;
GRANT SELECT, DELETE ON analytics.events TO analytics_maintenance;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.daily_counts TO analytics_maintenance;
CREATE POLICY maintenance_sites ON analytics.sites FOR SELECT TO analytics_maintenance USING (true);
CREATE POLICY maintenance_read ON analytics.events FOR SELECT TO analytics_maintenance USING (true);
CREATE POLICY maintenance_remove ON analytics.events FOR DELETE TO analytics_maintenance USING (true);
CREATE POLICY maintenance_counts ON analytics.daily_counts TO analytics_maintenance
    USING (true) WITH CHECK (true);

-- Rotina invocada pelo mantenedor. Só os registros efetivamente removidos
-- alimentam o histórico. Uma falha reverte a instrução inteira.
CREATE FUNCTION analytics.compact(p_limit int DEFAULT 5000)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    first_day date := (statement_timestamp() AT TIME ZONE 'UTC')::date - 364;
    processed int;
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN
        RAISE EXCEPTION 'invalid batch limit';
    END IF;
    -- Uma execução por banco na mesma transação. Reserva o par (1017, 3)
    -- para impedir que processos concorrentes selecionem o mesmo lote.
    PERFORM pg_advisory_xact_lock(1017, 3);
    WITH expired AS (
        SELECT e.site_id, e.id FROM analytics.events e
        JOIN analytics.sites s ON s.id = e.site_id
        WHERE e.received_at < statement_timestamp() - s.retention_days * interval '24 hours'
        ORDER BY e.received_at, e.site_id, e.id LIMIT p_limit
    ), removed AS (
        DELETE FROM analytics.events e USING expired x
        WHERE e.site_id = x.site_id AND e.id = x.id
        RETURNING e.site_id, (e.received_at AT TIME ZONE 'UTC')::date AS day, e.kind, e.dimension
    ), rollup AS (
        INSERT INTO analytics.daily_counts AS d (site_id, day, kind, dimension, total)
            SELECT site_id, day, kind, dimension, count(*)
            FROM removed WHERE day >= first_day
            GROUP BY site_id, day, kind, dimension
        ON CONFLICT (site_id, day, kind, dimension)
            DO UPDATE SET total = d.total + excluded.total
    )
    SELECT count(*) INTO processed FROM removed;
    DELETE FROM analytics.daily_counts WHERE day < first_day;
    RETURN processed;
END;
$$;
REVOKE ALL ON FUNCTION analytics.compact(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.compact(int) TO analytics_maintenance;
COMMIT;
