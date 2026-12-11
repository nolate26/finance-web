-- Ficha de BANCOS (2026-12-11): comentarios de las tablas nuevas bank_ficha_statements y
-- bank_ficha_kpis. Correr DESPUÉS del "prisma db push" que las crea:
--
--   npx prisma db execute --file prisma/sql/bank_ficha_comments.sql
--
-- y después volver a correr la capa ai (suma ai.reported_bank_financials / ai.reported_bank_kpis):
--
--   npx prisma db execute --file prisma/sql/phase_c_ai_schema_2026-11-23.sql

COMMENT ON TABLE public.bank_ficha_statements IS 'Estados financieros reportados de la ficha de BANCOS (hoja Send Ficha, macro SubirFichaBanco → POST /api/ficha/ingest con kind=bank). Mismas columnas y clave única que ficha_statements; tabla aparte para no mezclar líneas de bancos con Stock Selection / Resumen de Resultados. Vista para IA: ai.reported_bank_financials.';
COMMENT ON COLUMN public.bank_ficha_statements.ticker      IS 'Ticker Bloomberg canónico (MAYÚSCULA), FK a empresas_industrias_v2.ticker_bloomberg. Ej: BCI CI EQUITY.';
COMMENT ON COLUMN public.bank_ficha_statements.currency    IS 'Moneda reportada (celda C7). Ej: CLP.';
COMMENT ON COLUMN public.bank_ficha_statements.fx          IS 'Tipo de cambio moneda local por USD de la carga (celda C6).';
COMMENT ON COLUMN public.bank_ficha_statements.period_type IS 'A anual | Q trimestre | L LTM (uno por banco) | Y acumulado del año (par Acumulado / Acumulado n-1).';
COMMENT ON COLUMN public.bank_ficha_statements.year        IS 'Año fiscal (LTM y acumulado: el del último trimestre; Acumulado n-1: el anterior).';
COMMENT ON COLUMN public.bank_ficha_statements.quarter     IS '0 en anuales; 1..4 en trimestres, LTM y acumulados.';
COMMENT ON COLUMN public.bank_ficha_statements.period_end  IS 'Fecha de cierre del período (fila Period End).';
COMMENT ON COLUMN public.bank_ficha_statements.section     IS 'Income Statement | Balance Sheet | Cash Flow.';
COMMENT ON COLUMN public.bank_ficha_statements.line        IS 'Línea de la hoja (Revenues, Net Interest Income, Provision Expenses, Gross loans, Total deposits, Tangible Equity, Overdue loans…). Repetidas dentro de la sección llevan sufijo " (2)".';
COMMENT ON COLUMN public.bank_ficha_statements.line_order  IS 'Orden de la línea dentro de la sección.';
COMMENT ON COLUMN public.bank_ficha_statements.value       IS 'Valor reportado, en millones de la moneda reportada (costos y provisiones en negativo).';
COMMENT ON COLUMN public.bank_ficha_statements.updated_at  IS 'Última carga.';

COMMENT ON TABLE public.bank_ficha_kpis IS 'KPIs reportados de la ficha de BANCOS (bloque KPIs de la hoja Send Ficha, por subtítulo). Mismas columnas y clave única que ficha_kpis. Vista para IA: ai.reported_bank_kpis.';
COMMENT ON COLUMN public.bank_ficha_kpis.ticker      IS 'Ticker Bloomberg canónico, FK a empresas_industrias_v2.ticker_bloomberg.';
COMMENT ON COLUMN public.bank_ficha_kpis.currency    IS 'Moneda reportada.';
COMMENT ON COLUMN public.bank_ficha_kpis.fx          IS 'Tipo de cambio local por USD de la carga.';
COMMENT ON COLUMN public.bank_ficha_kpis.period_type IS 'A | Q | L | Y (ver bank_ficha_statements).';
COMMENT ON COLUMN public.bank_ficha_kpis.year        IS 'Año fiscal.';
COMMENT ON COLUMN public.bank_ficha_kpis.quarter     IS '0 en anuales; 1..4 si no.';
COMMENT ON COLUMN public.bank_ficha_kpis.period_end  IS 'Fecha de cierre del período.';
COMMENT ON COLUMN public.bank_ficha_kpis.section     IS 'Subtítulo del bloque de KPIs.';
COMMENT ON COLUMN public.bank_ficha_kpis.kpi         IS 'Nombre del KPI (repetidos llevan sufijo " (2)").';
COMMENT ON COLUMN public.bank_ficha_kpis.kpi_order   IS 'Orden dentro del bloque.';
COMMENT ON COLUMN public.bank_ficha_kpis.value       IS 'Valor del KPI.';
COMMENT ON COLUMN public.bank_ficha_kpis.updated_at  IS 'Última carga.';
