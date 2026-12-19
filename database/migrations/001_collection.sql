BEGIN;
CREATE SCHEMA analytics;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;

CREATE TABLE analytics.sites (
    id uuid PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE analytics.origins (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    origin text NOT NULL CHECK (length(origin) BETWEEN 1 AND 255),
    PRIMARY KEY (site_id, origin)
);

CREATE TABLE analytics.events (
    site_id uuid REFERENCES analytics.sites ON DELETE CASCADE,
    id uuid NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL,
    dimension text,
    PRIMARY KEY (site_id, id),
    CHECK (
        (kind = 'page_view' AND dimension IS NULL)
        OR (kind = 'section_view' AND dimension IS NOT NULL
            AND dimension IN ('intro','projects','knowledge','about','contact'))
        OR (kind = 'contact_clicked' AND dimension IS NOT NULL
            AND dimension IN ('email','linkedin','whatsapp'))
    )
);
CREATE INDEX events_site_time ON analytics.events (site_id, received_at DESC);

-- Acesso fechado até que políticas e papéis de execução sejam configurados.
ALTER TABLE analytics.sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.events ENABLE ROW LEVEL SECURITY;
COMMIT;
