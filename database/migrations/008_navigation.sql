BEGIN;
ALTER TABLE analytics.catalog DROP CONSTRAINT catalog_kind_check,
    ADD CONSTRAINT catalog_kind_check CHECK (kind IN ('page_view','section_view','contact_clicked','custom'));

-- A dimensão da visualização é a página. A página de contexto é a
-- anterior nas visualizações e a atual nos eventos de seção.
ALTER TABLE analytics.events DROP CONSTRAINT valid_dimension,
    ADD COLUMN context_page text,
    ADD CONSTRAINT valid_dimension CHECK (
        (kind='page_view' OR (kind IN ('section_view','contact_clicked','custom') AND dimension IS NOT NULL))
        AND (context_page IS NULL OR (
            kind IN ('page_view','section_view') AND dimension IS NOT NULL
            AND context_page ~ '^[a-z][a-z0-9_]{0,47}$'
        ))
    );
GRANT INSERT (context_page) ON analytics.events TO analytics_writer;

ALTER TABLE analytics.daily_counts
    ADD COLUMN context_page text,
    DROP CONSTRAINT daily_counts_site_id_day_kind_dimension_key,
    ADD CONSTRAINT daily_counts_context UNIQUE NULLS NOT DISTINCT (site_id,day,kind,dimension,context_page);

CREATE FUNCTION analytics.registered_code(p_site uuid,p_kind text,p_value jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM analytics.catalog c
        WHERE c.site_id=p_site AND c.kind=p_kind AND c.enabled
          AND jsonb_typeof(p_value)='string' AND c.dimension=p_value #>> '{}'
    )
$$;
REVOKE ALL ON FUNCTION analytics.registered_code(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.registered_code(uuid,text,jsonb) TO analytics_writer;

-- Preserva as permissões e a validação de sessões da migração 005.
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
           OR NOT coalesce(CASE e->>'type'
             WHEN 'page_view' THEN
                (e - 'id' - 'type') = '{}'::jsonb OR (
                  e - ARRAY['id','type','page','previous'] = '{}'::jsonb
                  AND analytics.registered_code(p_site,'page_view',e->'page')
                  AND (NOT (e ? 'previous') OR analytics.registered_code(p_site,'page_view',e->'previous'))
                )
             WHEN 'section_view' THEN
                e - ARRAY['id','type','section','page'] = '{}'::jsonb
                AND analytics.registered_code(p_site,'section_view',e->'section')
                AND (NOT (e ? 'page') OR analytics.registered_code(p_site,'page_view',e->'page'))
             WHEN 'contact_clicked' THEN
                e - ARRAY['id','type','channel'] = '{}'::jsonb
                AND analytics.registered_code(p_site,'contact_clicked',e->'channel')
             WHEN 'custom' THEN
                e - ARRAY['id','type','name'] = '{}'::jsonb
                AND analytics.registered_code(p_site,'custom',e->'name')
           END,false)
    ) THEN RETURN -1; END IF;

    INSERT INTO analytics.events (site_id,id,kind,dimension,context_page)
        SELECT p_site,e.id,e.type,coalesce(e.section,e.channel,e.name,e.page),
            CASE WHEN e.type='page_view' THEN e.previous WHEN e.type='section_view' THEN e.page END
        FROM jsonb_to_recordset(p_events)
             AS e(id uuid,type text,section text,channel text,name text,page text,previous text)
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

-- A rotina principal continua chamando compact_events na mesma transação.
CREATE OR REPLACE FUNCTION analytics.compact_events(p_limit int DEFAULT 5000)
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
        RETURNING e.site_id, (e.received_at AT TIME ZONE 'UTC')::date AS day, e.kind, e.dimension, e.context_page
    ), rollup AS (
        INSERT INTO analytics.daily_counts AS d (site_id, day, kind, dimension, total, context_page)
            SELECT site_id, day, kind, dimension, count(*), context_page
            FROM removed WHERE day >= first_day
            GROUP BY site_id, day, kind, dimension, context_page
        ON CONFLICT (site_id, day, kind, dimension, context_page)
            DO UPDATE SET total = d.total + excluded.total
    )
    SELECT count(*) INTO processed FROM removed;
    DELETE FROM analytics.daily_counts WHERE day < first_day;
    RETURN processed;
END;
$$;
COMMIT;
