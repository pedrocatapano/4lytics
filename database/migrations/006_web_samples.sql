BEGIN;

-- Uma linha por documento. Os percentis usam os valores individuais
-- dentro da retenção. Não são calculados a partir de médias diárias.
CREATE TABLE analytics.web_samples (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    id uuid NOT NULL,
    received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    revision int NOT NULL CHECK (revision BETWEEN 1 AND 65535),
    device text NOT NULL CHECK (device IN ('mobile','tablet','desktop')),
    lcp int, inp int, cls int, fcp int, ttfb int, load_ms int,
    scripts int NOT NULL, rejections int NOT NULL, failures int NOT NULL,
    tasks int, resources int, resource_ms int,
    PRIMARY KEY (site_id,id)
);
CREATE INDEX web_samples_recent ON analytics.web_samples(site_id,received_at);
ALTER TABLE analytics.web_samples ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.web_samples TO analytics_reader;
CREATE POLICY member_samples ON analytics.web_samples FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, INSERT, UPDATE ON analytics.web_samples TO analytics_writer;
CREATE POLICY writer_samples ON analytics.web_samples TO analytics_writer
    USING (site_id IN (SELECT id FROM analytics.sites))
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, DELETE ON analytics.web_samples TO analytics_maintenance;
CREATE POLICY maintain_samples ON analytics.web_samples TO analytics_maintenance USING (true);

GRANT analytics_writer TO CURRENT_USER;
GRANT CREATE ON SCHEMA analytics TO analytics_writer;
CREATE FUNCTION analytics.observe(p_site uuid,p_origin text,t jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    max_batches integer;
    k text;
    fields text[] := ARRAY['id','device','revision','lcp','inp','cls','fcp','ttfb','load',
                           'scripts','rejections','failures','tasks','resources','resourceMs'];
BEGIN
    SELECT s.batches_per_minute INTO max_batches
    FROM analytics.sites s JOIN analytics.origins o ON o.site_id=s.id
    WHERE s.id=p_site AND s.enabled AND o.origin=p_origin;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF t IS NULL OR jsonb_typeof(t) <> 'object' THEN RETURN -1; END IF;
    IF NOT (t ?& fields) OR t - fields <> '{}'::jsonb
        OR coalesce(t->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        OR coalesce(t->>'device','') NOT IN ('mobile','tablet','desktop') THEN RETURN -1; END IF;
    FOREACH k IN ARRAY fields[3:] LOOP
        IF t->k = 'null'::jsonb AND k NOT IN ('revision','scripts','rejections','failures') THEN CONTINUE; END IF;
        IF jsonb_typeof(t->k) <> 'number' OR (t->>k) !~ '^[0-9]{1,10}$' THEN RETURN -1; END IF;
        IF (t->>k)::bigint > (CASE WHEN k='resourceMs' THEN 1000000000
            WHEN k IN ('lcp','inp','cls','fcp','ttfb','load') THEN 3600000 ELSE 65535 END)
            THEN RETURN -1; END IF;
    END LOOP;
    IF (t->>'revision')::int=0 OR ((t->>'resources' IS NULL) <> (t->>'resourceMs' IS NULL))
        OR (t->>'resources'='0' AND t->>'resourceMs'<>'0') THEN RETURN -1; END IF;

    -- A cota é compartilhada com os eventos e as sessões.
    INSERT INTO analytics.ingest_budget AS b VALUES (
        p_site, date_trunc('minute', statement_timestamp()), 1
    ) ON CONFLICT (site_id) DO UPDATE
        SET minute_start = greatest(b.minute_start, excluded.minute_start),
            batches = CASE WHEN b.minute_start < excluded.minute_start THEN 1 ELSE b.batches + 1 END
        WHERE b.minute_start < excluded.minute_start OR b.batches < max_batches;
    IF NOT FOUND THEN RETURN -2; END IF;
    INSERT INTO analytics.web_samples AS s
        (site_id,id,revision,device,lcp,inp,cls,fcp,ttfb,load_ms,scripts,rejections,failures,tasks,resources,resource_ms)
    VALUES (p_site,(t->>'id')::uuid,(t->>'revision')::int,t->>'device',
        (t->>'lcp')::int,(t->>'inp')::int,(t->>'cls')::int,(t->>'fcp')::int,(t->>'ttfb')::int,(t->>'load')::int,
        (t->>'scripts')::int,(t->>'rejections')::int,(t->>'failures')::int,
        (t->>'tasks')::int,(t->>'resources')::int,(t->>'resourceMs')::int)
    ON CONFLICT (site_id,id) DO UPDATE SET
        revision=excluded.revision,lcp=excluded.lcp,inp=excluded.inp,cls=excluded.cls,
        fcp=excluded.fcp,ttfb=excluded.ttfb,load_ms=excluded.load_ms,
        scripts=excluded.scripts,rejections=excluded.rejections,failures=excluded.failures,
        tasks=excluded.tasks,resources=excluded.resources,resource_ms=excluded.resource_ms
    WHERE excluded.revision > s.revision;
    RETURN 0;
END;
$$;
REVOKE ALL ON FUNCTION analytics.observe(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.observe(uuid,text,jsonb) TO analytics_collector;
ALTER FUNCTION analytics.observe(uuid,text,jsonb) OWNER TO analytics_writer;
REVOKE CREATE ON SCHEMA analytics FROM analytics_writer;
REVOKE analytics_writer FROM CURRENT_USER;

ALTER FUNCTION analytics.compact(int) RENAME TO compact_activity;
CREATE FUNCTION analytics.compact(p_limit int DEFAULT 5000)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    activity int;
    samples int;
BEGIN
    activity := analytics.compact_activity(p_limit);
    WITH expired AS (
        SELECT w.site_id,w.id FROM analytics.web_samples w JOIN analytics.sites s ON w.site_id=s.id
        WHERE w.received_at < statement_timestamp() - s.retention_days * interval '24 hours'
        ORDER BY w.received_at,w.site_id,w.id LIMIT p_limit
    )
    DELETE FROM analytics.web_samples w USING expired e WHERE w.site_id=e.site_id AND w.id=e.id;
    GET DIAGNOSTICS samples = ROW_COUNT;
    RETURN activity + samples;
END;
$$;
REVOKE ALL ON FUNCTION analytics.compact(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.compact(int) TO analytics_maintenance;
COMMIT;
