-- Comentarios de bz_performance_attribution (2026-12-10). Correr después del deploy (db push):
--   npx prisma db execute --file prisma/sql/bz_performance_attribution_comments.sql

COMMENT ON TABLE bz_performance_attribution IS 'Performance attribution mensual de los fondos de Brasil vs Ibovespa. Excel PA_DD_MM_YYYY.xlsx (pa_brasil_to_db.py → /api/ingest BzPerformanceAttribution, reemplazo por fecha y fondo). Todo en puntos base (100 = 1%).';
COMMENT ON COLUMN bz_performance_attribution.report_date IS 'Fecha del informe (del nombre del archivo).';
COMMENT ON COLUMN bz_performance_attribution.fund IS 'PATRIA LONG BIASED (hoja Acumulado) o PATRIA LONG ONLY (hoja LO).';
COMMENT ON COLUMN bz_performance_attribution.period IS 'MTD = mes del informe; YTD = acumulado del año.';
COMMENT ON COLUMN bz_performance_attribution.section IS 'sector = un sector; total = fila Total de la tabla de sectores; best / worst = ranking de los 10 mejores / peores activos.';
COMMENT ON COLUMN bz_performance_attribution.rank IS 'Orden de la fila dentro de su tabla en el Excel. En best/worst, 1 = el mejor / el peor.';
COMMENT ON COLUMN bz_performance_attribution.label IS 'Nombre del sector (en portugués) o del activo, tal cual viene en el Excel.';
COMMENT ON COLUMN bz_performance_attribution.official_bps IS 'P&L Oficial del fondo, bps. En best/worst es el P&L Bps del activo.';
COMMENT ON COLUMN bz_performance_attribution.ibov_bps IS 'P&L Ibovespa Calc, bps. NULL en best/worst.';
COMMENT ON COLUMN bz_performance_attribution.diff_bps IS 'P&L Oficial menos P&L Ibovespa Calc, bps. NULL en best/worst.';
COMMENT ON COLUMN bz_performance_attribution.source_file IS 'Nombre del Excel de origen.';
