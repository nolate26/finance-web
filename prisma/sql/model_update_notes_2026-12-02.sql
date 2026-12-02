-- model_update_notes (2026-12-02): comentario libre por versión de modelo, desde el deep-dive.
-- Correr DESPUÉS de `npx prisma db push` (que crea la tabla):
--   npx prisma db execute --file prisma/sql/model_update_notes_2026-12-02.sql
-- y luego regenerar/aplicar el schema ai (ya incluye la vista ai.model_update_notes):
--   npx prisma db execute --file prisma/sql/phase_c_ai_schema_2026-11-23.sql

COMMENT ON TABLE model_update_notes IS
  'Comentario libre del equipo sobre por qué/cuándo se actualizó una versión de un modelo del analista (ej. "post 3Q26", "post TSX"). Se escribe en el deep-dive (ModelExplorer / BankModelExplorer). Sin FK a propósito: el ingest reescribe model_headers/bank_headers y no debe pisar las notas.';
COMMENT ON COLUMN model_update_notes.kind        IS '''company'' = model_headers | ''bank'' = bank_headers.';
COMMENT ON COLUMN model_update_notes.ticker      IS 'Ticker Bloomberg del header comentado.';
COMMENT ON COLUMN model_update_notes.update_date IS 'Versión del modelo (= update_date del header).';
COMMENT ON COLUMN model_update_notes.note        IS 'Comentario (máx. 300 caracteres).';
COMMENT ON COLUMN model_update_notes.updated_by  IS 'Email de quien lo escribió o editó por última vez.';
COMMENT ON COLUMN model_update_notes.updated_at  IS 'Última edición.';
