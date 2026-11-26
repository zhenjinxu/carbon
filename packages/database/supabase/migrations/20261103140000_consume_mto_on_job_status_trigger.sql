-- MES completes the last operation by updating jobOperation.status = 'Done';
-- sync_finish_job_operation then sets job.status = 'Completed' directly, which
-- bypasses the ERP Complete route. Add a database-level hook so every path that
-- completes a job also consumes its Make to Order child outputs.
CREATE OR REPLACE FUNCTION consume_mto_on_job_completed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.status = 'Completed' AND OLD.status IS DISTINCT FROM 'Completed' THEN
    PERFORM consume_make_to_order_allocations_for_job(
      NEW.id,
      COALESCE(NEW."updatedBy", NEW."createdBy")
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS consume_mto_on_job_completed ON "job";
CREATE TRIGGER consume_mto_on_job_completed
  AFTER UPDATE OF status ON "job"
  FOR EACH ROW
  WHEN (NEW.status = 'Completed' AND OLD.status IS DISTINCT FROM 'Completed')
  EXECUTE FUNCTION consume_mto_on_job_completed();
