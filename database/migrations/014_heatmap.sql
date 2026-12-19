BEGIN;

CREATE TABLE analytics.heat_cells (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    day date NOT NULL,
    page text NOT NULL, section text NOT NULL,
    layout smallint NOT NULL CHECK (layout BETWEEN 1 AND 99),
    device text NOT NULL CHECK (device IN ('mobile','tablet','desktop')),
    x smallint NOT NULL CHECK (x BETWEEN 0 AND 39),
    y smallint NOT NULL CHECK (y BETWEEN 0 AND 23),
    hits bigint NOT NULL CHECK (hits > 0),
    PRIMARY KEY (site_id,day,page,section,layout,device,x,y)
);
-- O recibo impede que a repetição de um lote some os mesmos cliques.
CREATE TABLE analytics.heat_receipts (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    id uuid NOT NULL, day date NOT NULL,
    PRIMARY KEY (site_id,id)
);
CREATE INDEX heat_receipts_age ON analytics.heat_receipts(site_id,day);
ALTER TABLE analytics.heat_cells ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.heat_cells TO analytics_reader;
CREATE POLICY member_heat_cells ON analytics.heat_cells FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, INSERT, UPDATE ON analytics.heat_cells TO analytics_writer;
CREATE POLICY writer_heat_cells ON analytics.heat_cells TO analytics_writer
    USING (site_id IN (SELECT id FROM analytics.sites))
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, DELETE ON analytics.heat_cells TO analytics_maintenance;
CREATE POLICY maintain_heat_cells ON analytics.heat_cells TO analytics_maintenance USING (true);

ALTER TABLE analytics.heat_receipts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.heat_receipts TO analytics_reader;
CREATE POLICY member_heat_receipts ON analytics.heat_receipts FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, INSERT, UPDATE ON analytics.heat_receipts TO analytics_writer;
CREATE POLICY writer_heat_receipts ON analytics.heat_receipts TO analytics_writer
    USING (site_id IN (SELECT id FROM analytics.sites))
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, DELETE ON analytics.heat_receipts TO analytics_maintenance;
CREATE POLICY maintain_heat_receipts ON analytics.heat_receipts TO analytics_maintenance USING (true);


GRANT analytics_writer TO CURRENT_USER;
GRANT CREATE ON SCHEMA analytics TO analytics_writer;
CREATE FUNCTION analytics.collect_heat(p_site uuid,p_origin text,t jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    max_batches integer;
    fields text[] := ARRAY['id','page','section','device','layout','cells'];
    cell jsonb;
    total int := 0;
    today date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
    SELECT s.batches_per_minute INTO max_batches
    FROM analytics.sites s JOIN analytics.origins o ON o.site_id=s.id
    WHERE s.id=p_site AND s.enabled AND o.origin=p_origin;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF t IS NULL OR jsonb_typeof(t) <> 'object' THEN RETURN -1; END IF;
    IF NOT (t ?& fields) OR t - fields <> '{}'::jsonb
        OR coalesce(t->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR coalesce(t->>'device','') NOT IN ('mobile','tablet','desktop')
        OR NOT analytics.registered_code(p_site,'page_view',t->'page')
        OR NOT analytics.registered_code(p_site,'section_view',t->'section')
        OR jsonb_typeof(t->'layout') <> 'number' OR t->>'layout' !~ '^[1-9][0-9]?$'
        OR jsonb_typeof(t->'cells') <> 'array' THEN RETURN -1; END IF;
    IF jsonb_array_length(t->'cells') NOT BETWEEN 1 AND 20 THEN RETURN -1; END IF;
    FOR cell IN SELECT value FROM jsonb_array_elements(t->'cells') LOOP
        IF jsonb_typeof(cell) <> 'object' THEN RETURN -1; END IF;
        IF NOT (cell ?& ARRAY['x','y','count']) OR cell - ARRAY['x','y','count'] <> '{}'::jsonb
            OR jsonb_typeof(cell->'x') <> 'number' OR cell->>'x' !~ '^([0-9]|[1-3][0-9])$'
            OR jsonb_typeof(cell->'y') <> 'number' OR cell->>'y' !~ '^([0-9]|1[0-9]|2[0-3])$'
            OR jsonb_typeof(cell->'count') <> 'number' OR cell->>'count' !~ '^[1-9][0-9]?$'
            THEN RETURN -1; END IF;
        total := total + (cell->>'count')::int;
        IF total > 20 THEN RETURN -1; END IF;
    END LOOP;
    -- A cota é compartilhada com os eventos e as sessões.
    INSERT INTO analytics.ingest_budget AS b VALUES (
        p_site, date_trunc('minute', statement_timestamp()), 1
    ) ON CONFLICT (site_id) DO UPDATE
        SET minute_start = greatest(b.minute_start, excluded.minute_start),
            batches = CASE WHEN b.minute_start < excluded.minute_start THEN 1 ELSE b.batches + 1 END
        WHERE b.minute_start < excluded.minute_start OR b.batches < max_batches;
    IF NOT FOUND THEN RETURN -2; END IF;
    INSERT INTO analytics.heat_receipts VALUES (p_site,(t->>'id')::uuid,today)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 0; END IF;
    INSERT INTO analytics.heat_cells AS h
    SELECT p_site,today,t->>'page',t->>'section',(t->>'layout')::int,t->>'device',x,y,sum(count)
    FROM jsonb_to_recordset(t->'cells') AS cells(x int,y int,count int)
    GROUP BY x,y
    ON CONFLICT (site_id,day,page,section,layout,device,x,y)
        DO UPDATE SET hits=h.hits+excluded.hits;
    RETURN 0;
END;
$$;
REVOKE ALL ON FUNCTION analytics.collect_heat(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.collect_heat(uuid,text,jsonb) TO analytics_collector;
ALTER FUNCTION analytics.collect_heat(uuid,text,jsonb) OWNER TO analytics_writer;
REVOKE CREATE ON SCHEMA analytics FROM analytics_writer;
REVOKE analytics_writer FROM CURRENT_USER;

ALTER FUNCTION analytics.compact(int) RENAME TO compact_before_heat;
CREATE FUNCTION analytics.compact(p_limit int DEFAULT 5000)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    activity int;
    removed int;
BEGIN
    activity := analytics.compact_before_heat(p_limit);
    WITH expired AS (
        SELECT h.ctid FROM analytics.heat_cells h JOIN analytics.sites s ON s.id=h.site_id
        WHERE h.day < (statement_timestamp() AT TIME ZONE 'UTC')::date - (s.retention_days-1)
        ORDER BY h.day LIMIT p_limit
    )
    DELETE FROM analytics.heat_cells h USING expired e WHERE h.ctid=e.ctid;
    GET DIAGNOSTICS removed = ROW_COUNT;
    activity := activity + removed;
    WITH expired AS (
        SELECT h.ctid FROM analytics.heat_receipts h JOIN analytics.sites s ON s.id=h.site_id
        WHERE h.day < (statement_timestamp() AT TIME ZONE 'UTC')::date - (s.retention_days-1)
        ORDER BY h.day LIMIT p_limit
    )
    DELETE FROM analytics.heat_receipts h USING expired e WHERE h.ctid=e.ctid;
    GET DIAGNOSTICS removed = ROW_COUNT;
    activity := activity + removed;
    RETURN activity;
END;
$$;
REVOKE ALL ON FUNCTION analytics.compact(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.compact(int) TO analytics_maintenance;
COMMIT;
