BEGIN;
-- O catálogo de etapas é imutável. Arquivar interrompe novas entradas.
CREATE TABLE analytics.goals (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    steps text[] NOT NULL CHECK (cardinality(steps) BETWEEN 2 AND 5 AND steps[cardinality(steps)] LIKE 'custom:%'),
    created_at timestamptz NOT NULL DEFAULT now(),
    archived boolean NOT NULL DEFAULT false,
    PRIMARY KEY (site_id,id)
);
CREATE UNIQUE INDEX active_goal_name ON analytics.goals(site_id,lower(name)) WHERE NOT archived;

-- Um único estado por meta e sessão. A remoção da sessão elimina o vínculo.
CREATE TABLE analytics.goal_runs (
    site_id uuid NOT NULL,
    goal_id uuid NOT NULL,
    visit_id uuid NOT NULL,
    stage smallint NOT NULL CHECK (stage BETWEEN 1 AND 5),
    receipt uuid,
    confirmed_at timestamptz,
    PRIMARY KEY (site_id,goal_id,visit_id),
    FOREIGN KEY (site_id,goal_id) REFERENCES analytics.goals(site_id,id) ON DELETE CASCADE,
    FOREIGN KEY (site_id,visit_id) REFERENCES analytics.visits(site_id,id) ON DELETE CASCADE,
    UNIQUE (site_id,goal_id,receipt),
    CHECK (confirmed_at IS NULL OR receipt IS NOT NULL)
);
CREATE INDEX runs_by_visit ON analytics.goal_runs(site_id,visit_id);
ALTER TABLE analytics.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.goal_runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.goals,analytics.goal_runs TO analytics_reader;
CREATE POLICY read_goals ON analytics.goals FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
CREATE POLICY read_runs ON analytics.goal_runs FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));

GRANT INSERT,UPDATE(archived) ON analytics.goals TO analytics_admin;
GRANT UPDATE(confirmed_at) ON analytics.goal_runs TO analytics_admin;
CREATE POLICY create_goal ON analytics.goals FOR INSERT TO analytics_admin
    WITH CHECK (site_id IN (SELECT analytics.owned_sites()));
CREATE POLICY archive_goal ON analytics.goals FOR UPDATE TO analytics_admin
    USING (site_id IN (SELECT analytics.owned_sites())) WITH CHECK (archived);
CREATE POLICY confirm_run ON analytics.goal_runs FOR UPDATE TO analytics_admin
    USING (site_id IN (SELECT analytics.owned_sites()) AND confirmed_at IS NULL AND receipt IS NOT NULL)
    WITH CHECK (confirmed_at IS NOT NULL AND site_id IN (SELECT analytics.owned_sites()));
ALTER TABLE analytics.site_audit DROP CONSTRAINT site_audit_action_check,
    ADD CONSTRAINT site_audit_action_check CHECK (action IN ('created','updated','goal_created','goal_archived','goal_confirmed'));
ALTER TABLE analytics.site_audit ADD COLUMN goal_id uuid;
GRANT INSERT(goal_id) ON analytics.site_audit TO analytics_admin;

GRANT SELECT ON analytics.goals TO analytics_writer;
GRANT SELECT,INSERT(site_id,goal_id,visit_id,stage,receipt),UPDATE(stage,receipt) ON analytics.goal_runs TO analytics_writer;
CREATE POLICY active_goals ON analytics.goals FOR SELECT TO analytics_writer USING (NOT archived);
CREATE POLICY writer_runs ON analytics.goal_runs TO analytics_writer
    USING (site_id IN (SELECT id FROM analytics.sites))
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites) AND confirmed_at IS NULL);

-- Mantém o caminho de inserção em lote da migração 008 para clientes sem funil.
GRANT analytics_writer TO CURRENT_USER;
CREATE OR REPLACE FUNCTION analytics.collect(p_site uuid, p_origin text, p_events jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    v jsonb;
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
        INSERT INTO analytics.visits AS t (site_id,id,device,source,active,views,depth,contact)
        VALUES (p_site,(v->>'id')::uuid,v->>'device',v->>'source',(v->>'active')::int,
                (v->>'views')::int,(v->>'depth')::int,(v->>'contact')::boolean)
        ON CONFLICT (site_id,id) DO UPDATE SET
            active = greatest(t.active,excluded.active),
            views = greatest(t.views,excluded.views),
            depth = greatest(t.depth,excluded.depth),
            contact = t.contact OR excluded.contact;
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
