-- Guard: a parent job cannot complete while any Make to Order child job
-- allocation points at a child that is not Completed/Closed.
CREATE OR REPLACE FUNCTION assert_mto_children_completed(p_job_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_open_children TEXT;
BEGIN
  SELECT string_agg(DISTINCT child."jobId", ', ')
    INTO v_open_children
    FROM "mrpAllocation" a
    JOIN "jobMaterial" jm ON jm.id = a."jobMaterialId"
    LEFT JOIN "job" child ON child.id = a."sourceId"
   WHERE a."jobId" = p_job_id
     AND jm."methodType" = 'Make to Order'
     AND a."sourceType" = 'Production Order'
     AND a.status IN ('Open', 'Partially Consumed')
     AND (child.id IS NULL OR child.status NOT IN ('Completed', 'Closed'));

  IF v_open_children IS NOT NULL THEN
    RAISE EXCEPTION
      'Cannot complete job: Make to Order child jobs are not completed: %',
      v_open_children;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION guard_mto_children_on_job_complete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'Completed' AND OLD.status IS DISTINCT FROM 'Completed' THEN
    PERFORM assert_mto_children_completed(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_mto_children_on_job_complete ON "job";
CREATE TRIGGER guard_mto_children_on_job_complete
  BEFORE UPDATE OF status ON "job"
  FOR EACH ROW
  EXECUTE FUNCTION guard_mto_children_on_job_complete();

-- Consume one child job's output into an already completed parent. Used when a
-- child job finishes after its parent (legacy/out-of-order scenario).
CREATE OR REPLACE FUNCTION consume_mto_allocation_for_child(
  p_parent_job_id TEXT,
  p_child_job_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_allocation RECORD;
  v_qty NUMERIC;
  v_total NUMERIC := 0;
  v_location_id TEXT;
  v_storage_unit_id TEXT;
BEGIN
  SELECT "locationId" INTO v_location_id
    FROM "job" WHERE id = p_parent_job_id;

  FOR v_allocation IN
    SELECT a.id, a."jobMaterialId", a."allocatedQuantity", a."consumedQuantity",
           jm."itemId", jm."estimatedQuantity", jm."quantityIssued"
      FROM "mrpAllocation" a
      JOIN "jobMaterial" jm ON jm.id = a."jobMaterialId"
     WHERE a."jobId" = p_parent_job_id
       AND a."sourceType" = 'Production Order'
       AND a."sourceId" = p_child_job_id
       AND a.status IN ('Open', 'Partially Consumed')
  LOOP
    v_qty := v_allocation."allocatedQuantity" - v_allocation."consumedQuantity";
    CONTINUE WHEN v_qty <= 0;

    UPDATE "mrpAllocation"
       SET "consumedQuantity" = "allocatedQuantity",
           status = 'Consumed'::"mrpAllocationStatus",
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE id = v_allocation.id;

    SELECT "storageUnitId" INTO v_storage_unit_id
      FROM "itemLedger"
     WHERE "itemId" = v_allocation."itemId"
       AND "locationId" = v_location_id
       AND quantity > 0
     ORDER BY "createdAt" DESC
     LIMIT 1;

    INSERT INTO "itemLedger" (
      "entryType", "documentType", "documentId", "companyId",
      "itemId", quantity, "locationId", "storageUnitId", "createdBy"
    )
    SELECT 'Consumption', 'Job Consumption', p_parent_job_id, j."companyId",
           v_allocation."itemId", -v_qty, v_location_id,
           v_storage_unit_id, p_user_id
      FROM "job" j
     WHERE j.id = p_parent_job_id;

    UPDATE "jobMaterial"
       SET "quantityIssued" = LEAST(
             "estimatedQuantity",
             COALESCE("quantityIssued", 0) + v_qty
           ),
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE id = v_allocation."jobMaterialId";

    v_total := v_total + v_qty;
  END LOOP;

  RETURN v_total;
END;
$$;

-- Extend the completion hook: consume the completed job's own MTO materials,
-- and if it is a child whose parent is already completed, consume this child's
-- allocation into the parent immediately.
CREATE OR REPLACE FUNCTION consume_mto_on_job_completed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_parent_job_id TEXT;
  v_parent_status TEXT;
BEGIN
  IF NEW.status = 'Completed' AND OLD.status IS DISTINCT FROM 'Completed' THEN
    PERFORM consume_make_to_order_allocations_for_job(
      NEW.id,
      COALESCE(NEW."updatedBy", NEW."createdBy")
    );

    v_parent_job_id := NEW."customFields"->'explodedFrom'->>'parentJobId';
    IF v_parent_job_id IS NOT NULL THEN
      SELECT status INTO v_parent_status FROM "job" WHERE id = v_parent_job_id;
      IF v_parent_status = 'Completed' THEN
        PERFORM consume_mto_allocation_for_child(
          v_parent_job_id,
          NEW.id,
          COALESCE(NEW."updatedBy", NEW."createdBy")
        );
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
