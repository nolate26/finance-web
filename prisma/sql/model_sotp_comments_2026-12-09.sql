-- Comentarios de la tabla model_sotp (SOTP / ejercicios del analista en el deep-dive).
-- Correr DESPUÉS de crear la tabla con `npx prisma db push`:
--   npx prisma db execute --file prisma/sql/model_sotp_comments_2026-12-09.sql
COMMENT ON TABLE  model_sotp             IS 'SOTP o ejercicio rápido del analista (imagen o PDF en R2) adjunto al modelo de una compañía o banco; botón SOTP del deep-dive. Se muestra el más reciente y el historial.';
COMMENT ON COLUMN model_sotp.kind        IS 'company (model_headers) | bank (bank_headers)';
COMMENT ON COLUMN model_sotp.ticker      IS 'Ticker Bloomberg en MAYÚSCULA, ej. ENAEX CI EQUITY';
COMMENT ON COLUMN model_sotp.file_url    IS 'URL pública del archivo en R2 (carpeta sotp/)';
COMMENT ON COLUMN model_sotp.file_key    IS 'Key del objeto en R2, para borrarlo al eliminar la fila';
COMMENT ON COLUMN model_sotp.mime_type   IS 'image/png | image/jpeg | image/webp | application/pdf';
COMMENT ON COLUMN model_sotp.file_name   IS 'Nombre original del archivo subido';
COMMENT ON COLUMN model_sotp.note        IS 'Comentario del analista que acompaña la imagen';
COMMENT ON COLUMN model_sotp.uploaded_by IS 'Email de quien lo subió';
COMMENT ON COLUMN model_sotp.created_at  IS 'Fecha de subida';
