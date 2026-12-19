BEGIN;
-- Agrupamento por estado ou região sem gravar o nome ou o código em texto aberto.
ALTER TABLE analytics.access_records ADD COLUMN region_key text
  CHECK (region_key ~ '^[a-f0-9]{64}$');
-- Mantém as assinaturas anteriores durante a atualização do coletor.
GRANT analytics_writer TO CURRENT_USER;
GRANT CREATE ON SCHEMA analytics TO analytics_writer;
CREATE FUNCTION analytics.collect_access(p_site uuid,p_origin text,p_payload jsonb,
    p_lookup text,p_sealed text,p_location_key text,p_country_key text,p_region_key text,p_clicks int,p_ended boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    n int;
BEGIN
    IF jsonb_typeof(p_payload->'visit') IS DISTINCT FROM 'object' THEN RETURN -1; END IF;
    n := analytics.collect(p_site,p_origin,p_payload);
    IF n IS NULL OR n<0 THEN RETURN n; END IF;
    INSERT INTO analytics.access_records AS a(site_id,visit_id,lookup,sealed,location_key,country_key,region_key,clicks,last_click_at)
      VALUES (p_site,(p_payload->'visit'->>'id')::uuid,p_lookup,p_sealed,p_location_key,p_country_key,p_region_key,p_clicks,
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
REVOKE ALL ON FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,text,text,text,int,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,text,text,text,int,boolean) TO analytics_collector;
ALTER FUNCTION analytics.collect_access(uuid,text,jsonb,text,text,text,text,text,int,boolean) OWNER TO analytics_writer;
REVOKE CREATE ON SCHEMA analytics FROM analytics_writer;
REVOKE analytics_writer FROM CURRENT_USER;

COMMIT;
