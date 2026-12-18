-- ═══════════════════════════════════════════════════════════════════════════════
-- liquidity_snapshot — documentación para el servidor MCP
-- ═══════════════════════════════════════════════════════════════════════════════
-- Correr DESPUÉS de `npx prisma db push` (que es quien crea la tabla).
-- Idempotente: COMMENT ON reemplaza el comentario anterior, se puede re-ejecutar.
--
--   npx prisma db execute --file prisma/sql/liquidity_snapshot_comments.sql
-- Después re-correr prisma/sql/phase_c_ai_schema_2026-11-23.sql (suma ai.mkt_liquidity).
-- ═══════════════════════════════════════════════════════════════════════════════

COMMENT ON TABLE liquidity_snapshot IS
'Liquidez por ticker Bloomberg: monto diario transado promedio a 5 días, 3 meses y 6 meses, en USD (unidades, no millones). Una fila por ticker, sin historia. La carga el script de Bloomberg vía POST /api/ingest (table LiquiditySnapshot): con replace=true borra la tabla e inserta la foto completa en UNA transacción (si falla queda la foto anterior); sin replace hace upsert por ticker. Ticker canónico (UPPER, espacios colapsados), cruza por igualdad con empresas_industrias_v2.ticker_bloomberg. La muestra el deep-dive (/companies, pestaña Consensus Estimates, card Market Snapshot) en USD mn. Vista para IA: ai.mkt_liquidity.';

COMMENT ON COLUMN liquidity_snapshot.ticker IS 'Ticker Bloomberg canónico ("CCU CI EQUITY"). Único.';
COMMENT ON COLUMN liquidity_snapshot.date IS 'Fecha de la foto.';
COMMENT ON COLUMN liquidity_snapshot.currency IS 'Moneda de los montos; siempre USD.';
COMMENT ON COLUMN liquidity_snapshot.avg_daily_value_traded_5d IS 'Promedio diario de monto transado, últimos 5 días, en USD (unidades). NULL si Bloomberg no lo entrega.';
COMMENT ON COLUMN liquidity_snapshot.avg_daily_value_traded_3m IS 'Promedio diario de monto transado, últimos 3 meses, en USD (unidades).';
COMMENT ON COLUMN liquidity_snapshot.avg_daily_value_traded_6m IS 'Promedio diario de monto transado, últimos 6 meses, en USD (unidades).';
COMMENT ON COLUMN liquidity_snapshot.updated_at IS 'Cuándo se escribió la fila (lo pone Prisma).';
