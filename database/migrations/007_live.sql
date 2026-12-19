BEGIN;

-- Legado: sem evidência de progresso, só o início da sessão é conhecido.
ALTER TABLE analytics.visits ADD COLUMN last_activity_at timestamptz;
ALTER TABLE analytics.visits ALTER COLUMN last_activity_at SET DEFAULT statement_timestamp();
CREATE INDEX visits_site_activity ON analytics.visits
    (site_id, (coalesce(last_activity_at,started_at)) DESC);

-- collect aplica os máximos cumulativos antes deste gatilho. Um reenvio
-- sem progresso não renova a presença nem aceita relógios do navegador.
CREATE FUNCTION analytics.touch_visit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    NEW.last_activity_at := greatest(OLD.started_at, OLD.last_activity_at, statement_timestamp());
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION analytics.touch_visit() FROM PUBLIC;
CREATE TRIGGER mark_activity BEFORE UPDATE OF active,views,depth,contact ON analytics.visits
    FOR EACH ROW WHEN (
        NEW.active > OLD.active OR NEW.views > OLD.views OR
        NEW.depth > coalesce(OLD.depth,-1) OR (NEW.contact AND NOT OLD.contact)
    ) EXECUTE FUNCTION analytics.touch_visit();
COMMIT;
