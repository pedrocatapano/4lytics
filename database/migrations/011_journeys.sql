BEGIN;
-- O resumo expira junto com a sessão. Visitas anteriores continuam sem medição.
ALTER TABLE analytics.visits ADD COLUMN journey jsonb;

CREATE FUNCTION analytics.valid_journey(p_site uuid, j jsonb, active_seconds int, view_count int)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    p jsonb;
    s jsonb;
    spent int := 0;
    part int;
    seen text[] := '{}';
    pairs text[] := '{}';
    key text;
BEGIN
    IF jsonb_typeof(j) <> 'object' OR view_count=0 THEN RETURN false; END IF;
    IF NOT j ?& ARRAY['first','last','limited','revision','pages','sections']
       OR j-ARRAY['first','last','limited','revision','pages','sections'] <> '{}'::jsonb
       OR jsonb_typeof(j->'revision') <> 'number' OR (j->>'revision') !~ '^[1-9][0-9]{0,9}$'
       OR jsonb_typeof(j->'limited') <> 'boolean'
       OR jsonb_typeof(j->'pages') <> 'array' OR jsonb_typeof(j->'sections') <> 'array'
       OR jsonb_typeof(j->'first') NOT IN ('string','null')
       OR jsonb_typeof(j->'last') NOT IN ('string','null')
       THEN RETURN false; END IF;
    IF (j->>'revision')::bigint>2147483647 OR jsonb_array_length(j->'pages')>least(50,view_count)
       OR jsonb_array_length(j->'sections')>24
       OR (view_count=1 AND j->'first'<>j->'last') THEN RETURN false; END IF;

    FOR p IN SELECT value FROM jsonb_array_elements(j->'pages') LOOP
        IF jsonb_typeof(p)<>'object' THEN RETURN false; END IF;
        IF NOT p ?& ARRAY['page','seconds'] OR p-ARRAY['page','seconds']<>'{}'::jsonb
           OR jsonb_typeof(p->'seconds')<>'number' OR (p->>'seconds') !~ '^[0-9]{1,5}$'
           OR NOT analytics.registered_code(p_site,'page_view',p->'page')
           OR (p->>'page')=ANY(seen) THEN RETURN false; END IF;
        spent := spent+(p->>'seconds')::int;
        seen := array_append(seen,p->>'page');
    END LOOP;
    IF spent>active_seconds
       OR (j->>'first' IS NOT NULL AND NOT (j->>'first')=ANY(seen))
       OR (j->>'last' IS NOT NULL AND NOT (j->>'last')=ANY(seen))
       THEN RETURN false; END IF;

    FOR s IN SELECT value FROM jsonb_array_elements(j->'sections') LOOP
        IF jsonb_typeof(s)<>'object' THEN RETURN false; END IF;
        key := (s->>'page')||':'||(s->>'section');
        IF NOT s ?& ARRAY['page','section','seconds'] OR s-ARRAY['page','section','seconds']<>'{}'::jsonb
           OR jsonb_typeof(s->'page')<>'string' OR NOT (s->>'page')=ANY(seen)
           OR jsonb_typeof(s->'seconds')<>'number' OR (s->>'seconds') !~ '^[0-9]{1,5}$'
           OR NOT analytics.registered_code(p_site,'section_view',s->'section')
           OR key=ANY(pairs) THEN RETURN false; END IF;
        pairs := array_append(pairs,key);
    END LOOP;
    FOR p IN SELECT value FROM jsonb_array_elements(j->'pages') LOOP
        SELECT coalesce(sum((value->>'seconds')::int),0) INTO part
        FROM jsonb_array_elements(j->'sections') WHERE value->>'page'=p->>'page';
        IF part>(p->>'seconds')::int THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION analytics.valid_journey(uuid,jsonb,int,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.valid_journey(uuid,jsonb,int,int) TO analytics_writer;

-- Mesma assinatura e permissões da 010. A validação pesada vem após a cota.
GRANT analytics_writer TO CURRENT_USER;
CREATE OR REPLACE FUNCTION analytics.collect(p_site uuid, p_origin text, p_events jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    v jsonb;
    campaign_key uuid;
    max_batches integer;
    written integer;
    tracking boolean := false;
    item jsonb;
    fresh jsonb[] := '{}';
    goal record;
    visit_key uuid;
    achieved integer;
    prior integer;
    completion uuid;
    token text;
BEGIN
    SELECT s.batches_per_minute INTO max_batches
    FROM analytics.sites s JOIN analytics.origins o ON o.site_id = s.id
    WHERE s.id = p_site AND s.enabled AND o.origin = p_origin;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_events IS NULL THEN RETURN 0; END IF;
    -- Clientes antigos usam apenas o array. O envelope novo admite uma
    -- atualização cumulativa sem incrementar a contagem de eventos.
    IF jsonb_typeof(p_events) = 'object' THEN
        IF p_events ? 'goals' THEN
            IF p_events->'goals' <> 'true'::jsonb THEN RETURN -1; END IF;
            tracking := true;
            p_events := p_events - 'goals';
        END IF;
        IF NOT (p_events ?& ARRAY['events','visit']) OR
           p_events - 'events' - 'visit' <> '{}'::jsonb THEN RETURN -1; END IF;
        v := p_events->'visit';
        p_events := p_events->'events';
        IF jsonb_typeof(v) <> 'object' THEN RETURN -1; END IF;
        IF NOT (v ?& ARRAY['id','device','source','active','views','depth','contact'])
           OR v - ARRAY['journey','campaign','id','device','source','active','views','depth','contact'] <> '{}'::jsonb
           OR coalesce(v->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR coalesce(v->>'device','') NOT IN ('mobile','tablet','desktop')
           OR coalesce(v->>'source','') NOT IN ('direct','search','social','linkedin','github','referral','internal')
           OR jsonb_typeof(v->'active') <> 'number' OR (v->>'active') !~ '^[0-9]{1,5}$'
           OR jsonb_typeof(v->'views') <> 'number' OR (v->>'views') !~ '^[0-9]{1,5}$'
           OR v->'depth' NOT IN ('null'::jsonb,'0','25','50','75','90','100')
           OR jsonb_typeof(v->'contact') <> 'boolean' THEN RETURN -1; END IF;
        IF v ? 'campaign' AND (jsonb_typeof(v->'campaign') <> 'string' OR
           (v->>'campaign') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
           THEN RETURN -1; END IF;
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

    IF v ? 'journey' AND NOT analytics.valid_journey(p_site,v->'journey',(v->>'active')::int,(v->>'views')::int)
        THEN RETURN -1; END IF;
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

    IF tracking THEN
        -- Ordem de recebimento e posição no lote. Reenvios não avançam etapas.
        written := 0;
        FOR item IN SELECT value FROM jsonb_array_elements(p_events) WITH ORDINALITY AS t(value,pos) ORDER BY pos LOOP
            INSERT INTO analytics.events(site_id,id,kind,dimension,context_page)
            VALUES (p_site,(item->>'id')::uuid,item->>'type',
                coalesce(item->>'section',item->>'channel',item->>'name',item->>'page'),
                CASE item->>'type' WHEN 'page_view' THEN item->>'previous' WHEN 'section_view' THEN item->>'page' END)
            ON CONFLICT DO NOTHING;
            IF FOUND THEN
                fresh := array_append(fresh,item);
                written := written + 1;
            END IF;
        END LOOP;
    ELSE
        INSERT INTO analytics.events (site_id,id,kind,dimension,context_page)
            SELECT p_site,e.id,e.type,coalesce(e.section,e.channel,e.name,e.page),
                CASE WHEN e.type='page_view' THEN e.previous WHEN e.type='section_view' THEN e.page END
            FROM jsonb_to_recordset(p_events)
                 AS e(id uuid,type text,section text,channel text,name text,page text,previous text)
            ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS written = ROW_COUNT;
    END IF;
    IF v IS NOT NULL THEN
        -- Um SDK com catálogo antigo ainda pode entregar eventos e visitas.
        -- Apenas o primeiro INSERT atribui a campanha. Reenvios não a substituem.
        IF v ? 'campaign' THEN
            SELECT id INTO campaign_key FROM analytics.campaigns
                WHERE site_id=p_site AND id=(v->>'campaign')::uuid AND NOT archived;
        END IF;
        INSERT INTO analytics.visits AS t (site_id,id,device,source,active,views,depth,contact,campaign_id,journey)
        VALUES (p_site,(v->>'id')::uuid,v->>'device',v->>'source',(v->>'active')::int,
                (v->>'views')::int,(v->>'depth')::int,(v->>'contact')::boolean,campaign_key,v->'journey')
        ON CONFLICT (site_id,id) DO UPDATE SET
            active = greatest(t.active,excluded.active),
            views = greatest(t.views,excluded.views),
            depth = greatest(t.depth,excluded.depth),
            contact = t.contact OR excluded.contact,
            journey = CASE
                WHEN excluded.journey IS NULL THEN t.journey
                WHEN t.journey IS NULL AND t.views=0 THEN excluded.journey
                WHEN (excluded.journey->>'revision')::int > (t.journey->>'revision')::int
                  AND excluded.journey->'first'=t.journey->'first'
                  AND excluded.views >= t.views AND excluded.active >= t.active
                  AND (excluded.views > t.views OR excluded.journey->'last'=t.journey->'last')
                  THEN excluded.journey
                ELSE t.journey END;
    END IF;
    -- A gravação da sessão serializa lotes concorrentes da mesma visita.
    IF tracking AND written > 0 THEN
        visit_key := (v->>'id')::uuid;
        FOR goal IN
            SELECT g.id,g.steps FROM analytics.goals g
            JOIN analytics.visits s ON s.site_id=g.site_id AND s.id=visit_key
            WHERE g.site_id=p_site AND NOT g.archived
              AND s.started_at > statement_timestamp()-interval '24 hours'
        LOOP
            SELECT r.stage INTO prior FROM analytics.goal_runs r
            WHERE r.site_id=p_site AND r.goal_id=goal.id AND r.visit_id=visit_key;
            prior := coalesce(prior,0);
            achieved := prior;
            completion := NULL;
            FOREACH item IN ARRAY fresh LOOP
                EXIT WHEN achieved=cardinality(goal.steps);
                token := (item->>'type') || ':' ||
                    coalesce(item->>'section',item->>'channel',item->>'name',item->>'page','');
                IF token=goal.steps[achieved+1] THEN
                    achieved := achieved+1;
                    IF achieved=cardinality(goal.steps) THEN completion := (item->>'id')::uuid; END IF;
                END IF;
            END LOOP;
            IF achieved>prior THEN
                INSERT INTO analytics.goal_runs(site_id,goal_id,visit_id,stage,receipt)
                    VALUES (p_site,goal.id,visit_key,achieved,completion)
                ON CONFLICT (site_id,goal_id,visit_id) DO UPDATE
                    SET stage=excluded.stage,receipt=excluded.receipt;
            END IF;
        END LOOP;
    END IF;
    RETURN written;
END;
$$;


REVOKE analytics_writer FROM CURRENT_USER;
COMMIT;
