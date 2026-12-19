BEGIN;
ALTER TABLE analytics.visits ADD COLUMN ended_at timestamptz;

-- Uma linha por visita. A chave de busca é específica do site.
CREATE TABLE analytics.access_records (
  site_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  lookup text NOT NULL CHECK (lookup ~ '^[a-f0-9]{64}$'),
  sealed text NOT NULL CHECK (length(sealed) BETWEEN 40 AND 2048),
  clicks int CHECK (clicks BETWEEN 0 AND 999999),
  last_click_at timestamptz,
  PRIMARY KEY (site_id,visit_id),
  FOREIGN KEY (site_id,visit_id) REFERENCES analytics.visits(site_id,id) ON DELETE CASCADE
);
CREATE INDEX access_by_address ON analytics.access_records(site_id,lookup);
ALTER TABLE analytics.access_records ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.access_records TO analytics_admin;
CREATE POLICY owner_access ON analytics.access_records FOR SELECT TO analytics_admin
  USING (site_id IN (SELECT analytics.owned_sites()));
GRANT SELECT,INSERT,UPDATE(clicks,last_click_at) ON analytics.access_records TO analytics_writer;
CREATE POLICY write_access ON analytics.access_records TO analytics_writer
  USING (site_id IN (SELECT id FROM analytics.sites)) WITH CHECK (site_id IN (SELECT id FROM analytics.sites));

-- A coleta original valida origem, site, cota e conteúdo antes da gravação.
-- A transação conserva o IP do primeiro lote, mesmo no reenvio por outra rede.
GRANT analytics_writer TO CURRENT_USER;
GRANT CREATE ON SCHEMA analytics TO analytics_writer;
CREATE FUNCTION analytics.collect_access(p_site uuid,p_origin text,p_payload jsonb,
    p_lookup text,p_sealed text,p_clicks int,p_ended boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    n int;
BEGIN
    IF jsonb_typeof(p_payload->'visit') IS DISTINCT FROM 'object' THEN RETURN -1; END IF;
    n := analytics.collect(p_site,p_origin,p_payload);
    IF n IS NULL OR n<0 THEN RETURN n; END IF;
    INSERT INTO analytics.access_records AS a(site_id,visit_id,lookup,sealed,clicks,last_click_at)
      VALUES (p_site,(p_payload->'visit'->>'id')::uuid,p_lookup,p_sealed,p_clicks,
              CASE WHEN p_clicks>0 THEN statement_timestamp() END)
    ON CONFLICT (site_id,visit_id) DO UPDATE SET clicks=excluded.clicks,
      last_click_at=CASE WHEN excluded.clicks>0 THEN statement_timestamp() ELSE a.last_click_at END
      WHERE excluded.clicks>coalesce(a.clicks,-1);
    IF p_ended THEN
      UPDATE analytics.visits SET ended_at=statement_timestamp()
      WHERE site_id=p_site AND id=(p_payload->'visit'->>'id')::uuid AND ended_at IS NULL;
    END IF;
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,int,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,int,boolean) TO analytics_collector;
ALTER FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,int,boolean) OWNER TO analytics_writer;
REVOKE CREATE ON SCHEMA analytics FROM analytics_writer;
REVOKE analytics_writer FROM CURRENT_USER;

COMMIT;
