BEGIN;
CREATE TABLE analytics.visits (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    id uuid NOT NULL,
    started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    device text NOT NULL CHECK (device IN ('mobile','tablet','desktop')),
    source text NOT NULL CHECK (source IN ('direct','search','social','linkedin','github','referral','internal')),
    active int NOT NULL CHECK (active BETWEEN 0 AND 86400),
    views int NOT NULL CHECK (views BETWEEN 0 AND 99999),
    depth smallint CHECK (depth IN (0,25,50,75,90,100)),
    contact boolean NOT NULL,
    PRIMARY KEY (site_id,id)
);
CREATE INDEX visits_site_start ON analytics.visits(site_id,started_at);
CREATE TABLE analytics.visit_counts (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    day date NOT NULL,
    device text NOT NULL,
    source text NOT NULL,
    depth smallint,
    sessions bigint NOT NULL CHECK (sessions>0),
    active_seconds bigint NOT NULL,
    engaged bigint NOT NULL,
    contacts bigint NOT NULL,
    UNIQUE NULLS NOT DISTINCT (site_id,day,device,source,depth)
);
ALTER TABLE analytics.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.visit_counts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.visits, analytics.visit_counts TO analytics_reader;
CREATE POLICY member_visits ON analytics.visits FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
CREATE POLICY member_visit_counts ON analytics.visit_counts FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));

GRANT SELECT, INSERT, UPDATE ON analytics.visits TO analytics_writer;
CREATE POLICY writer_visits ON analytics.visits TO analytics_writer
    USING (site_id IN (SELECT id FROM analytics.sites))
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites));
GRANT SELECT, DELETE ON analytics.visits TO analytics_maintenance;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.visit_counts TO analytics_maintenance;
CREATE POLICY maintain_visits ON analytics.visits TO analytics_maintenance USING (true);
CREATE POLICY maintain_visit_counts ON analytics.visit_counts TO analytics_maintenance USING (true);

-- CREATE OR REPLACE mantém proprietário restrito e permissões de 002.
GRANT analytics_writer TO CURRENT_USER;
CREATE OR REPLACE FUNCTION analytics.collect(p_site uuid, p_origin text, p_events jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    v jsonb;
    max_batches integer;
    written integer;
BEGIN
    SELECT s.batches_per_minute INTO max_batches
    FROM analytics.sites s JOIN analytics.origins o ON o.site_id = s.id
    WHERE s.id = p_site AND s.enabled AND o.origin = p_origin;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_events IS NULL THEN RETURN 0; END IF;
    -- Clientes antigos usam apenas o array. O envelope novo admite uma
    -- atualização cumulativa sem incrementar a contagem de eventos.
    IF jsonb_typeof(p_events) = 'object' THEN
        IF NOT (p_events ?& ARRAY['events','visit']) OR
           p_events - 'events' - 'visit' <> '{}'::jsonb THEN RETURN -1; END IF;
        v := p_events->'visit';
        p_events := p_events->'events';
        IF jsonb_typeof(v) <> 'object' THEN RETURN -1; END IF;
        IF NOT (v ?& ARRAY['id','device','source','active','views','depth','contact'])
           OR v - ARRAY['id','device','source','active','views','depth','contact'] <> '{}'::jsonb
           OR coalesce(v->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR coalesce(v->>'device','') NOT IN ('mobile','tablet','desktop')
           OR coalesce(v->>'source','') NOT IN ('direct','search','social','linkedin','github','referral','internal')
           OR jsonb_typeof(v->'active') <> 'number' OR (v->>'active') !~ '^[0-9]{1,5}$'
           OR jsonb_typeof(v->'views') <> 'number' OR (v->>'views') !~ '^[0-9]{1,5}$'
           OR v->'depth' NOT IN ('null'::jsonb,'0','25','50','75','90','100')
           OR jsonb_typeof(v->'contact') <> 'boolean' THEN RETURN -1; END IF;
        IF (v->>'active')::int > 86400 THEN RETURN -1; END IF;
    END IF;
    IF jsonb_typeof(p_events) <> 'array' THEN RETURN -1; END IF;
    IF jsonb_array_length(p_events) > 20 OR (v IS NULL AND jsonb_array_length(p_events) = 0) THEN RETURN -1; END IF;

    -- Limite compartilhado entre instâncias. Também contabiliza lotes recusados
    -- pelo catálogo e reenvios para conter o custo de validação.
    INSERT INTO analytics.ingest_budget AS b VALUES (
        p_site, date_trunc('minute', statement_timestamp()), 1
    ) ON CONFLICT (site_id) DO UPDATE
        SET minute_start = greatest(b.minute_start, excluded.minute_start),
            batches = CASE WHEN b.minute_start < excluded.minute_start THEN 1 ELSE b.batches + 1 END
        WHERE b.minute_start < excluded.minute_start OR b.batches < max_batches;
    IF NOT FOUND THEN RETURN -2; END IF;

    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_events) AS items(e)
        WHERE jsonb_typeof(e) <> 'object'
           OR coalesce(e->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR NOT coalesce(CASE WHEN e->>'type' = 'page_view'
              THEN (e - 'id' - 'type') = '{}'::jsonb
              ELSE EXISTS (
                SELECT 1 FROM analytics.catalog c
                WHERE c.site_id = p_site AND c.enabled AND c.kind = e->>'type'
                  AND (e - 'id' - 'type') = jsonb_build_object(
                    CASE c.kind WHEN 'custom' THEN 'name'
                                WHEN 'section_view' THEN 'section' ELSE 'channel' END,
                    c.dimension)
              ) END, false)
    ) THEN RETURN -1; END IF;

    INSERT INTO analytics.events (site_id, id, kind, dimension)
        SELECT p_site, e.id, e.type, coalesce(e.section, e.channel, e.name)
        FROM jsonb_to_recordset(p_events)
             AS e(id uuid, type text, section text, channel text, name text)
        ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    IF v IS NOT NULL THEN
        INSERT INTO analytics.visits AS t (site_id,id,device,source,active,views,depth,contact)
        VALUES (p_site,(v->>'id')::uuid,v->>'device',v->>'source',(v->>'active')::int,
                (v->>'views')::int,(v->>'depth')::int,(v->>'contact')::boolean)
        ON CONFLICT (site_id,id) DO UPDATE SET
            active = greatest(t.active,excluded.active),
            views = greatest(t.views,excluded.views),
            depth = greatest(t.depth,excluded.depth),
            contact = t.contact OR excluded.contact;
    END IF;
    RETURN written;
END;
$$;

REVOKE analytics_writer FROM CURRENT_USER;

CREATE VIEW analytics.visit_totals WITH (security_invoker=true) AS
    SELECT site_id, (started_at AT TIME ZONE 'UTC')::date AS day, device, source, depth,
           1::bigint AS sessions, active::bigint AS active_seconds,
           (active >= 10 OR views >= 2 OR contact)::int::bigint AS engaged,
           contact::int::bigint AS contacts
    FROM analytics.visits
    UNION ALL
    SELECT site_id, day, device, source, depth, sessions, active_seconds, engaged, contacts
    FROM analytics.visit_counts;
GRANT SELECT ON analytics.visit_totals TO analytics_reader;

-- A rotina agendada já chama compact. Manter o contrato anterior para
-- eventos e retornar o total de detalhes removidos nas duas tabelas.
ALTER FUNCTION analytics.compact(int) RENAME TO compact_events;
CREATE FUNCTION analytics.compact(p_limit int DEFAULT 5000)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    first_day date := (statement_timestamp() AT TIME ZONE 'UTC')::date - 364;
    events_removed int;
    visits_removed int;
BEGIN
    events_removed := analytics.compact_events(p_limit);
    WITH expired AS (
        SELECT v.site_id,v.id FROM analytics.visits v JOIN analytics.sites s ON s.id=v.site_id
        WHERE v.started_at < statement_timestamp() - s.retention_days * interval '24 hours'
        ORDER BY v.started_at,v.site_id,v.id LIMIT p_limit
    ), removed AS (
        DELETE FROM analytics.visits v USING expired x
        WHERE v.site_id=x.site_id AND v.id=x.id
        RETURNING v.site_id, (v.started_at AT TIME ZONE 'UTC')::date AS day, v.device,
                  v.source,v.depth,v.active,v.views,v.contact
    ), added AS (
        INSERT INTO analytics.visit_counts AS d
            SELECT site_id,day,device,source,depth,count(*),sum(active),
                   count(*) FILTER (WHERE active >= 10 OR views >= 2 OR contact),
                   count(*) FILTER (WHERE contact)
            FROM removed WHERE day >= first_day
            GROUP BY site_id,day,device,source,depth
        ON CONFLICT (site_id,day,device,source,depth) DO UPDATE SET
            sessions=d.sessions+excluded.sessions,
            active_seconds=d.active_seconds+excluded.active_seconds,
            engaged=d.engaged+excluded.engaged, contacts=d.contacts+excluded.contacts
    )
    SELECT count(*) INTO visits_removed FROM removed;
    DELETE FROM analytics.visit_counts WHERE day < first_day;
    RETURN events_removed + visits_removed;
END;
$$;
REVOKE ALL ON FUNCTION analytics.compact(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.compact(int) TO analytics_maintenance;
COMMIT;
