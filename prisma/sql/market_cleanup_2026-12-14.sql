-- Limpieza de series de market por los cambios de Macro_to_db.py (2026-12).
-- Correr DESPUÉS de desplegar el ingest con upsert, y ANTES de la primera corrida del script
-- (que, sin archivo de estado, manda la historia completa de todas las series).
--   npx prisma db execute --file prisma/sql/market_cleanup_2026-12-14.sql
-- Todo en una transacción: si la guarda de choque de PK falla, no se aplica nada.

BEGIN;

-- 3. P/E de IPSA, BVL y Merval: el ticker cambió a MSCI (MXIPSAGC, MXNUPEGE, MXMRVLPA), con
--    otro nivel de P/E. La historia vieja se CONSERVA con otro nombre ("… – S&P") para no
--    mezclarla con la nueva. Guarda: aborta si ya existiera alguna fila con el nombre nuevo.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "PeHistorico"
     WHERE indice IN ('IPSA (Chile) – S&P', 'BVL (Peru) – S&P', 'Merval (Argentina) – S&P')
  ) THEN
    RAISE EXCEPTION 'Ya existen filas "– S&P" en PeHistorico: el renombre chocaría con la PK (date, indice).';
  END IF;
END $$;

UPDATE "PeHistorico"
   SET indice = indice || ' – S&P'
 WHERE indice IN ('IPSA (Chile)', 'BVL (Peru)', 'Merval (Argentina)');      -- 11.105 filas

-- 4. Series dadas de baja (en la base: "CRB Food" / "CRB Metals"; las demás nunca tuvieron datos).
DELETE FROM "CommodityHistorico"
 WHERE commodity IN ('CRB Food', 'CRB Metals', 'CRB FOOD Index', 'CRB METL Index',
                     'NBSK EU', 'BHK EU', 'NBSK CHINA', 'BHK CHINA', 'Salmon Miami (USD/lb)');  -- 2.505 filas

-- 5. Cambio de unidades / fuente: se borra la historia para que la recarga no mezcle escalas.
DELETE FROM "CommodityHistorico"
 WHERE commodity IN ('Copper HG1 (USD/lb)', 'US Diesel (USD/gal)', 'Rice (USD/cwt)',
                     'Chinese Port Inventories (Mt)', 'North Sea Nat Gas (GBp/th)');           -- 3.631 filas

COMMIT;
