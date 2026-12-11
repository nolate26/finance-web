-- 2026-12-11: fichas de BANCO que entraron a las tablas de empresas (ficha_statements /
-- ficha_kpis) porque se subieron antes del deploy de kind=bank (BCI CI EQUITY). Las mueve a
-- bank_ficha_statements / bank_ficha_kpis y las borra de las de empresas.
-- Un ticker es banco si tiene alguna línea propia de banco y ninguna de empresa.
--
--   npx prisma db execute --file prisma/sql/move_bank_fichas_2026-12-11.sql
--
-- Idempotente: volver a correrlo no hace nada (ya no quedan filas que mover).

BEGIN;

CREATE TEMP TABLE _bank_tickers ON COMMIT DROP AS
SELECT DISTINCT ticker FROM ficha_statements
WHERE line IN ('Net Interest Income', 'Gross loans', 'Total deposits')
  AND ticker NOT IN (SELECT ticker FROM ficha_statements WHERE line IN ('EBITDA', 'Total Net Debt', 'COGS'));

INSERT INTO bank_ficha_statements (ticker, currency, fx, period_type, year, quarter, period_end, section, line, line_order, value, updated_at)
SELECT ticker, currency, fx, period_type, year, quarter, period_end, section, line, line_order, value, updated_at
FROM ficha_statements WHERE ticker IN (SELECT ticker FROM _bank_tickers)
ON CONFLICT (ticker, period_type, year, quarter, section, line) DO UPDATE
  SET currency = EXCLUDED.currency, fx = EXCLUDED.fx, period_end = EXCLUDED.period_end,
      line_order = EXCLUDED.line_order, value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

INSERT INTO bank_ficha_kpis (ticker, currency, fx, period_type, year, quarter, period_end, section, kpi, kpi_order, value, updated_at)
SELECT ticker, currency, fx, period_type, year, quarter, period_end, section, kpi, kpi_order, value, updated_at
FROM ficha_kpis WHERE ticker IN (SELECT ticker FROM _bank_tickers)
ON CONFLICT (ticker, period_type, year, quarter, section, kpi) DO UPDATE
  SET currency = EXCLUDED.currency, fx = EXCLUDED.fx, period_end = EXCLUDED.period_end,
      kpi_order = EXCLUDED.kpi_order, value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

DELETE FROM ficha_kpis       WHERE ticker IN (SELECT ticker FROM _bank_tickers);
DELETE FROM ficha_statements WHERE ticker IN (SELECT ticker FROM _bank_tickers);

COMMIT;
