CREATE OR REPLACE FUNCTION release_surplus_mrp_allocations_for_job(
  p_job_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_job_ids TEXT[];
  v_material RECORD;
  v_allocation RECORD;
  v_allocated NUMERIC;
  v_surplus NUMERIC;
  v_available NUMERIC;
  v_take NUMERIC;
  v_new_allocated NUMERIC;
  v_status "mrpAllocationStatus";
  v_total NUMERIC := 0;
BEGIN
  WITH RECURSIVE job_tree AS (
    SELECT id FROM "job" WHERE id = p_job_id
    UNION ALL
    SELECT child.id
    FROM "job" child
    JOIN job_tree parent
      ON child."customFields"->'explodedFrom'->>'parentJobId' = parent.id
  )
  SELECT ARRAY(SELECT id FROM job_tree) INTO v_job_ids;

  IF v_job_ids IS NULL OR array_length(v_job_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_material IN
    SELECT jm.id, COALESCE(jm."estimatedQuantity", 0) AS target
    FROM "jobMaterial" jm
    WHERE jm."jobId" = ANY (v_job_ids)
  LOOP
    SELECT COALESCE(SUM(a."allocatedQuantity"), 0)
      INTO v_allocated
      FROM "mrpAllocation" a
     WHERE a."jobMaterialId" = v_material.id
       AND a.status IN ('Open', 'Partially Consumed');

    v_surplus := v_allocated - v_material.target;

    IF v_surplus <= 0 THEN
      CONTINUE;
    END IF;

    FOR v_allocation IN
      SELECT id, "allocatedQuantity", "consumedQuantity"
      FROM "mrpAllocation"
      WHERE "jobMaterialId" = v_material.id
        AND status IN ('Open', 'Partially Consumed')
      ORDER BY "createdAt" DESC
      FOR UPDATE
    LOOP
      EXIT WHEN v_surplus <= 0;

      v_available :=
        v_allocation."allocatedQuantity" - v_allocation."consumedQuantity";

      IF v_available <= 0 THEN
        CONTINUE;
      END IF;

      v_take := LEAST(v_surplus, v_available);
      v_new_allocated := v_allocation."allocatedQuantity" - v_take;

      IF v_new_allocated <= v_allocation."consumedQuantity" THEN
        IF v_allocation."consumedQuantity" > 0 THEN
          v_status := 'Consumed'::"mrpAllocationStatus";
        ELSE
          v_status := 'Released'::"mrpAllocationStatus";
        END IF;
      ELSIF v_allocation."consumedQuantity" <= 0 THEN
        v_status := 'Open'::"mrpAllocationStatus";
      ELSE
        v_status := 'Partially Consumed'::"mrpAllocationStatus";
      END IF;

      UPDATE "mrpAllocation"
         SET "allocatedQuantity" = v_new_allocated,
             status = v_status,
             "updatedBy" = p_user_id,
             "updatedAt" = NOW()
       WHERE id = v_allocation.id;

      v_surplus := v_surplus - v_take;
      v_total := v_total + v_take;
    END LOOP;
  END LOOP;

  RETURN v_total;
END;
$$;

GRANT EXECUTE ON FUNCTION release_surplus_mrp_allocations_for_job(TEXT, TEXT) TO authenticated, service_role;
