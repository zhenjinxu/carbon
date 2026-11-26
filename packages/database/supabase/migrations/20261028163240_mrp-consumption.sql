-- MRP allocation consumption (plan A): close the loop between allocations and
-- real material flow without touching the inventory ledger itself.
--
-- All functions are idempotent: they only look at allocations that are still
-- Open / Partially Consumed and never consume more than the remaining quantity.

CREATE OR REPLACE FUNCTION consume_mrp_allocations_for_job_material(
  p_job_material_id TEXT,
  p_quantity NUMERIC,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_remaining NUMERIC := p_quantity;
  v_row RECORD;
  v_take NUMERIC;
  v_total NUMERIC := 0;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN 0;
  END IF;

  FOR v_row IN
    SELECT id, "allocatedQuantity", "consumedQuantity"
    FROM "mrpAllocation"
    WHERE "jobMaterialId" = p_job_material_id
      AND status IN ('Open', 'Partially Consumed')
    ORDER BY "createdAt"
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;

    v_take := LEAST(
      v_remaining,
      v_row."allocatedQuantity" - v_row."consumedQuantity"
    );

    IF v_take <= 0 THEN
      CONTINUE;
    END IF;

    UPDATE "mrpAllocation"
       SET "consumedQuantity" = v_row."consumedQuantity" + v_take,
           status = CASE
                      WHEN v_row."consumedQuantity" + v_take >= v_row."allocatedQuantity"
                        THEN 'Consumed'::"mrpAllocationStatus"
                      ELSE 'Partially Consumed'::"mrpAllocationStatus"
                    END,
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE id = v_row.id;

    v_remaining := v_remaining - v_take;
    v_total := v_total + v_take;
  END LOOP;

  RETURN v_total;
END;
$$;

CREATE OR REPLACE FUNCTION consume_mrp_allocations_for_purchase_line(
  p_purchase_order_line_id TEXT,
  p_quantity NUMERIC,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_remaining NUMERIC := p_quantity;
  v_row RECORD;
  v_take NUMERIC;
  v_total NUMERIC := 0;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN 0;
  END IF;

  FOR v_row IN
    SELECT id, "allocatedQuantity", "consumedQuantity"
    FROM "mrpAllocation"
    WHERE "sourceType" = 'Purchase Order'
      AND "sourceId" = p_purchase_order_line_id
      AND status IN ('Open', 'Partially Consumed')
    ORDER BY "createdAt"
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;

    v_take := LEAST(
      v_remaining,
      v_row."allocatedQuantity" - v_row."consumedQuantity"
    );

    IF v_take <= 0 THEN
      CONTINUE;
    END IF;

    UPDATE "mrpAllocation"
       SET "consumedQuantity" = v_row."consumedQuantity" + v_take,
           status = CASE
                      WHEN v_row."consumedQuantity" + v_take >= v_row."allocatedQuantity"
                        THEN 'Consumed'::"mrpAllocationStatus"
                      ELSE 'Partially Consumed'::"mrpAllocationStatus"
                    END,
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE id = v_row.id;

    v_remaining := v_remaining - v_take;
    v_total := v_total + v_take;
  END LOOP;

  RETURN v_total;
END;
$$;

CREATE OR REPLACE FUNCTION release_mrp_allocations_for_job(
  p_job_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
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
  UPDATE "mrpAllocation" a
     SET status = 'Released'::"mrpAllocationStatus",
         "updatedBy" = p_user_id,
         "updatedAt" = NOW()
   WHERE a."jobId" IN (SELECT id FROM job_tree)
     AND a.status IN ('Open', 'Partially Consumed')
  RETURNING a."allocatedQuantity" - a."consumedQuantity" INTO v_total;

  RETURN COALESCE(v_total, 0);
END;
$$;

-- Reconcile a job's allocations with what has actually been issued: for each
-- material line, consume its allocations up to "quantityIssued" (FIFO). Safe to
-- call repeatedly; used after issue and before a new MRP run.
CREATE OR REPLACE FUNCTION reconcile_mrp_allocations_for_job(
  p_job_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_material RECORD;
  v_already NUMERIC;
  v_target NUMERIC;
  v_total NUMERIC := 0;
BEGIN
  FOR v_material IN
    SELECT jm.id, jm."quantityIssued"
    FROM "jobMaterial" jm
    WHERE jm."jobId" = p_job_id
  LOOP
    v_already := COALESCE(
      (
        SELECT SUM(a."consumedQuantity")
        FROM "mrpAllocation" a
        WHERE a."jobMaterialId" = v_material.id
      ),
      0
    );
    v_target := COALESCE(v_material."quantityIssued", 0) - v_already;

    IF v_target > 0 THEN
      v_total := v_total +
        consume_mrp_allocations_for_job_material(
          v_material.id,
          v_target,
          p_user_id
        );
    END IF;
  END LOOP;

  RETURN v_total;
END;
$$;

GRANT EXECUTE ON FUNCTION consume_mrp_allocations_for_job_material(TEXT, NUMERIC, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION consume_mrp_allocations_for_purchase_line(TEXT, NUMERIC, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION release_mrp_allocations_for_job(TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION reconcile_mrp_allocations_for_job(TEXT, TEXT) TO authenticated, service_role;
