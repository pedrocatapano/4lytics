BEGIN;

CREATE TABLE analytics.workspaces (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100)
);
CREATE TABLE analytics.memberships (
    workspace_id uuid REFERENCES analytics.workspaces ON DELETE CASCADE,
    user_id uuid NOT NULL,
    access_level text NOT NULL CHECK (access_level IN ('owner', 'viewer')),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_user ON analytics.memberships (user_id, workspace_id);

ALTER TABLE analytics.sites
    ADD COLUMN workspace_id uuid REFERENCES analytics.workspaces ON DELETE CASCADE,
    ADD COLUMN name text NOT NULL DEFAULT 'Site' CHECK (length(name) BETWEEN 1 AND 100),
    ADD COLUMN retention_days smallint NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 30),
    ADD COLUMN batches_per_minute int NOT NULL DEFAULT 120 CHECK (batches_per_minute BETWEEN 1 AND 10000);

-- Cada site da versão anterior recebe seu próprio espaço, sem acesso implícito.
INSERT INTO analytics.workspaces SELECT id, 'Site migrado' FROM analytics.sites;
UPDATE analytics.sites SET workspace_id = id;
ALTER TABLE analytics.sites ALTER COLUMN workspace_id SET NOT NULL;
CREATE INDEX sites_workspace ON analytics.sites (workspace_id);

CREATE TABLE analytics.catalog (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('section_view','contact_clicked','custom')),
    dimension text NOT NULL CHECK (dimension ~ '^[a-z][a-z0-9_]{0,47}$'),
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (site_id, kind, dimension)
);
-- Compatibilidade somente para os sites já existentes na migração 001.
INSERT INTO analytics.catalog(site_id, kind, dimension)
SELECT id, kind, dimension FROM analytics.sites CROSS JOIN (VALUES
    ('section_view','intro'), ('section_view','projects'), ('section_view','knowledge'),
    ('section_view','about'), ('section_view','contact'), ('contact_clicked','email'),
    ('contact_clicked','linkedin'), ('contact_clicked','whatsapp')
) AS previous(kind,dimension);

ALTER TABLE analytics.events DROP CONSTRAINT events_check,
    ADD CONSTRAINT valid_dimension CHECK (
        (kind = 'page_view' AND dimension IS NULL)
        OR (kind IN ('section_view','contact_clicked','custom') AND dimension IS NOT NULL)
    ),
    ADD CONSTRAINT registered_dimension FOREIGN KEY (site_id, kind, dimension)
        REFERENCES analytics.catalog(site_id, kind, dimension);

CREATE TABLE analytics.ingest_budget (
    site_id uuid PRIMARY KEY REFERENCES analytics.sites ON DELETE CASCADE,
    minute_start timestamptz NOT NULL,
    batches int NOT NULL CHECK (batches > 0)
);

CREATE ROLE analytics_reader NOLOGIN NOBYPASSRLS;
CREATE ROLE analytics_collector NOLOGIN NOBYPASSRLS;
CREATE ROLE analytics_writer NOLOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA analytics TO analytics_reader, analytics_collector, analytics_writer;
ALTER TABLE analytics.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.ingest_budget ENABLE ROW LEVEL SECURITY;

-- Contexto transitório colocado pelo serviço após autenticação. Nunca aceite
-- o identificador diretamente de um parâmetro de consulta do visitante.
GRANT SELECT ON analytics.memberships, analytics.workspaces, analytics.sites,
    analytics.origins, analytics.catalog, analytics.events TO analytics_reader;
CREATE POLICY own_membership ON analytics.memberships FOR SELECT TO analytics_reader
    USING (user_id = nullif(current_setting('analytics.user_id', true), '')::uuid);
CREATE POLICY member_workspace ON analytics.workspaces FOR SELECT TO analytics_reader
    USING (id IN (SELECT workspace_id FROM analytics.memberships));
CREATE POLICY member_sites ON analytics.sites FOR SELECT TO analytics_reader
    USING (workspace_id IN (SELECT workspace_id FROM analytics.memberships));
CREATE POLICY member_origins ON analytics.origins FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
CREATE POLICY member_catalog ON analytics.catalog FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));
CREATE POLICY member_events ON analytics.events FOR SELECT TO analytics_reader
    USING (site_id IN (SELECT id FROM analytics.sites));

-- O dono da rotina não possui as tabelas. A credencial de coleta recebe apenas EXECUTE.
GRANT SELECT ON analytics.sites, analytics.origins, analytics.catalog TO analytics_writer;
GRANT INSERT (site_id, id, kind, dimension) ON analytics.events TO analytics_writer;
GRANT SELECT, INSERT, UPDATE ON analytics.ingest_budget TO analytics_writer;
CREATE POLICY writable_sites ON analytics.sites FOR SELECT TO analytics_writer USING (enabled);
CREATE POLICY allowed_origins ON analytics.origins FOR SELECT TO analytics_writer USING (true);
CREATE POLICY allowed_events ON analytics.catalog FOR SELECT TO analytics_writer USING (enabled);
CREATE POLICY writer_budget ON analytics.ingest_budget TO analytics_writer USING (true) WITH CHECK (true);
CREATE POLICY writer_events ON analytics.events FOR INSERT TO analytics_writer
    WITH CHECK (site_id IN (SELECT id FROM analytics.sites));

GRANT analytics_writer TO CURRENT_USER;
GRANT CREATE ON SCHEMA analytics TO analytics_writer;

-- NULL = site/origem recusados, -1 = lote inválido, -2 = cota atingida.
CREATE FUNCTION analytics.collect(p_site uuid, p_origin text, p_events jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    max_batches integer;
    written integer;
BEGIN
    SELECT s.batches_per_minute INTO max_batches
    FROM analytics.sites s JOIN analytics.origins o ON o.site_id = s.id
    WHERE s.id = p_site AND s.enabled AND o.origin = p_origin;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_events IS NULL THEN RETURN 0; END IF;
    IF jsonb_typeof(p_events) <> 'array' THEN RETURN -1; END IF;
    IF jsonb_array_length(p_events) NOT BETWEEN 1 AND 20 THEN RETURN -1; END IF;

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
    RETURN written;
END;
$$;
REVOKE ALL ON FUNCTION analytics.collect(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.collect(uuid, text, jsonb) TO analytics_collector;
ALTER FUNCTION analytics.collect(uuid, text, jsonb) OWNER TO analytics_writer;
REVOKE CREATE ON SCHEMA analytics FROM analytics_writer;
REVOKE analytics_writer FROM CURRENT_USER;
COMMIT;
