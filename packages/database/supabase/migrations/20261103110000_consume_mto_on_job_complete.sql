-- When a parent job completes, its Make to Order materials were supplied by
-- child jobs and may still be sitting in stock (Assembly Output). Consume those
-- allocations and issue the child outputs into the parent so they do not remain
-- available as free inventory for later MRP runs.
CREATE OR REPLACE FUNCTION consume_make_to_order_allocations_for_job(
  p_job_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_material RECORD;
  v_allocation RECORD;
  v_need NUMERIC;
  v_qty NUMERIC;
  v_total NUMERIC := 0;
  v_material_consumed NUMERIC;
  v_location_id TEXT;
  v_storage_unit_id TEXT;
BEGIN
  SELECT "locationId" INTO v_location_id FROM "job" WHERE id = p_job_id;

  FOR v_material IN
    SELECT jm.id, jm."itemId", jm."quantityIssued", jm."estimatedQuantity"
      FROM "jobMaterial" jm
     WHERE jm."jobId" = p_job_id
       AND jm."methodType" = 'Make to Order'
       AND jm."requiresBatchTracking" = false
       AND jm."requiresSerialTracking" = false
       AND COALESCE(jm."quantityIssued", 0) < jm."estimatedQuantity"
  LOOP
    v_need := v_material."estimatedQuantity" - COALESCE(v_material."quantityIssued", 0);
    v_material_consumed := 0;

    FOR v_allocation IN
      SELECT a.*
        FROM "mrpAllocation" a
       WHERE a."jobMaterialId" = v_material.id
         AND a.status IN ('Open', 'Partially Consumed')
       ORDER BY a."createdAt"
    LOOP
      EXIT WHEN v_need <= 0;

      v_qty := LEAST(
        v_need,
        v_allocation."allocatedQuantity" - v_allocation."consumedQuantity"
      );
      CONTINUE WHEN v_qty <= 0;

      UPDATE "mrpAllocation"
         SET "consumedQuantity" = "consumedQuantity" + v_qty,
             status = CASE
               WHEN "consumedQuantity" + v_qty >= "allocatedQuantity"
                 THEN 'Consumed'::"mrpAllocationStatus"
               ELSE 'Partially Consumed'::"mrpAllocationStatus"
             END,
             "updatedBy" = p_user_id,
             "updatedAt" = NOW()
       WHERE id = v_allocation.id;

      SELECT "storageUnitId" INTO v_storage_unit_id
        FROM "itemLedger"
       WHERE "itemId" = v_material."itemId"
         AND "locationId" = v_location_id
         AND quantity > 0
       ORDER BY "createdAt" DESC
       LIMIT 1;

      INSERT INTO "itemLedger" (
        "entryType", "documentType", "documentId", "companyId",
        "itemId", quantity, "locationId", "storageUnitId", "createdBy"
      )
      SELECT 'Consumption', 'Job Consumption', p_job_id, j."companyId",
             v_material."itemId", -v_qty, v_location_id, v_storage_unit_id, p_user_id
        FROM "job" j
       WHERE j.id = p_job_id;

      v_need := v_need - v_qty;
      v_material_consumed := v_material_consumed + v_qty;
      v_total := v_total + v_qty;
    END LOOP;

    IF v_material_consumed > 0 THEN
      UPDATE "jobMaterial"
         SET "quantityIssued" = "estimatedQuantity",
             "updatedBy" = p_user_id,
             "updatedAt" = NOW()
       WHERE id = v_material.id;
    END IF;
  END LOOP;

  RETURN v_total;
END;
$$;

GRANT EXECUTE ON FUNCTION consume_make_to_order_allocations_for_job(TEXT, TEXT) TO authenticated, service_role;
