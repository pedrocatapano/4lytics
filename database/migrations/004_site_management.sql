BEGIN;
CREATE ROLE analytics_admin NOLOGIN NOBYPASSRLS;
GRANT analytics_reader TO analytics_admin;
GRANT INSERT, UPDATE(name, enabled, retention_days) ON analytics.sites TO analytics_admin;
GRANT INSERT, DELETE ON analytics.origins TO analytics_admin;
GRANT INSERT, UPDATE(enabled) ON analytics.catalog TO analytics_admin;

-- A identidade vem do serviço autenticado. A RLS de memberships restringe
-- o predicado aos vínculos do solicitante, inclusive em consultas agrupadas.
CREATE POLICY create_site ON analytics.sites FOR INSERT TO analytics_admin
  WITH CHECK (workspace_id IN (
    SELECT workspace_id FROM analytics.memberships WHERE access_level = 'owner'
  ));
CREATE POLICY edit_site ON analytics.sites FOR UPDATE TO analytics_admin
  USING (workspace_id IN (
    SELECT workspace_id FROM analytics.memberships WHERE access_level = 'owner'
  ));

CREATE FUNCTION analytics.owned_sites() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.id FROM analytics.sites s JOIN analytics.memberships m USING (workspace_id)
  WHERE m.access_level = 'owner'
$$;
REVOKE ALL ON FUNCTION analytics.owned_sites() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.owned_sites() TO analytics_admin;
CREATE POLICY add_origin ON analytics.origins FOR INSERT TO analytics_admin
  WITH CHECK (site_id IN (SELECT analytics.owned_sites()));
CREATE POLICY remove_origin ON analytics.origins FOR DELETE TO analytics_admin
  USING (site_id IN (SELECT analytics.owned_sites()));
CREATE POLICY add_dimension ON analytics.catalog FOR INSERT TO analytics_admin
  WITH CHECK (site_id IN (SELECT analytics.owned_sites()));
CREATE POLICY toggle_dimension ON analytics.catalog FOR UPDATE TO analytics_admin
  USING (site_id IN (SELECT analytics.owned_sites()));

CREATE TABLE analytics.site_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES analytics.sites ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created','updated')),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_site_time ON analytics.site_audit (site_id, recorded_at DESC);
ALTER TABLE analytics.site_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT (site_id, actor_id, action) ON analytics.site_audit TO analytics_admin;
CREATE POLICY own_audit ON analytics.site_audit FOR SELECT TO analytics_admin
  USING (site_id IN (SELECT analytics.owned_sites()));
CREATE POLICY log_changes ON analytics.site_audit FOR INSERT TO analytics_admin
  WITH CHECK (actor_id = nullif(current_setting('analytics.user_id',true),'')::uuid
    AND site_id IN (SELECT analytics.owned_sites()));
COMMIT;
