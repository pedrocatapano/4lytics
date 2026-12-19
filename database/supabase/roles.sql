-- Executar uma vez após 017 em PostgreSQL 17. Os dois logins ficam inativos até o provisionamento seguro.
CREATE ROLE fourlytics_console NOLOGIN NOINHERIT NOBYPASSRLS;
CREATE ROLE fourlytics_ingest NOLOGIN INHERIT NOBYPASSRLS;
GRANT analytics_admin TO fourlytics_console WITH INHERIT FALSE, SET TRUE;
GRANT analytics_collector TO fourlytics_ingest WITH INHERIT TRUE, SET FALSE;
GRANT analytics_maintenance TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
CREATE EXTENSION IF NOT EXISTS pg_cron;
