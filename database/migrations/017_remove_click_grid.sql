BEGIN;
-- Apenas posições agregadas e recibos. Os totais de cliques por sessão permanecem.
DROP FUNCTION analytics.compact(int);
ALTER FUNCTION analytics.compact_before_heat(int) RENAME TO compact;
GRANT analytics_writer TO CURRENT_USER;
DROP FUNCTION analytics.collect_heat(uuid,text,jsonb);
REVOKE analytics_writer FROM CURRENT_USER;
DROP TABLE analytics.heat_cells, analytics.heat_receipts;
COMMIT;
