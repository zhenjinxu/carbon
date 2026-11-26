-- Read-only enforcement for archived jobs.
-- The soft-archive flag is enforced in the database so no ERP/MES route can
-- edit an archived job (or its children) even if a UI button was missed.
CREATE OR REPLACE FUNCTION guard_archived_job_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_job_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'job' THEN
    IF TG_OP = 'DELETE' AND OLD."archivedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Job % is archived and read-only', OLD."jobId";
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD."archivedAt" IS NOT NULL
       AND NEW."archivedAt" IS NOT NULL
       AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Job % is archived and read-only', OLD."jobId";
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'productionEvent' THEN
    SELECT jo."jobId" INTO v_job_id
      FROM "jobOperation" jo
     WHERE jo.id = COALESCE(NEW."jobOperationId", OLD."jobOperationId");
  ELSE
    v_job_id := COALESCE(NEW."jobId", OLD."jobId");
  END IF;

  IF v_job_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM "job"
        WHERE id = v_job_id AND "archivedAt" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Job is archived and read-only (job id %)', v_job_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS guard_archived_job ON "job";
CREATE TRIGGER guard_archived_job
  BEFORE UPDATE OR DELETE ON "job"
  FOR EACH ROW EXECUTE FUNCTION guard_archived_job_write();

DROP TRIGGER IF EXISTS guard_archived_job_material ON "jobMaterial";
CREATE TRIGGER guard_archived_job_material
  BEFORE INSERT OR UPDATE OR DELETE ON "jobMaterial"
  FOR EACH ROW EXECUTE FUNCTION guard_archived_job_write();

DROP TRIGGER IF EXISTS guard_archived_job_operation ON "jobOperation";
CREATE TRIGGER guard_archived_job_operation
  BEFORE INSERT OR UPDATE OR DELETE ON "jobOperation"
  FOR EACH ROW EXECUTE FUNCTION guard_archived_job_write();

DROP TRIGGER IF EXISTS guard_archived_job_make_method ON "jobMakeMethod";
CREATE TRIGGER guard_archived_job_make_method
  BEFORE INSERT OR UPDATE OR DELETE ON "jobMakeMethod"
  FOR EACH ROW EXECUTE FUNCTION guard_archived_job_write();

DROP TRIGGER IF EXISTS guard_archived_job_event ON "productionEvent";
CREATE TRIGGER guard_archived_job_event
  BEFORE INSERT OR UPDATE OR DELETE ON "productionEvent"
  FOR EACH ROW EXECUTE FUNCTION guard_archived_job_write();
