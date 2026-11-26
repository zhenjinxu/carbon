-- Read-only regression checks for MRP / purchasing data integrity.
-- Run after any MRP or purchasing change:
--   psql -v company_id='<company id>' -f scripts/db/verify-mrp-purchasing.sql
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SELECT set_config('carbon.company_id', :'company_id', false);

DO $$
DECLARE
  v_company_id TEXT := current_setting('carbon.company_id');
  v_count INTEGER;
  v_qty NUMERIC;
BEGIN
  -- Active MRP allocations must only point at valid open PO statuses.
  SELECT count(*) INTO v_count
  FROM "mrpAllocation" a
  JOIN "purchaseOrderLine" pol
    ON pol.id = a."sourceId"
   AND pol."companyId" = a."companyId"
  JOIN "purchaseOrder" po
    ON po.id = pol."purchaseOrderId"
   AND po."companyId" = pol."companyId"
  WHERE a."companyId" = v_company_id
    AND a."sourceType" = 'Purchase Order'
    AND a."status" IN ('Open', 'Partially Consumed')
    AND po."status"::text NOT IN ('Planned', 'To Receive', 'To Receive and Invoice');

  IF v_count > 0 THEN
    RAISE EXCEPTION 'Found % active MRP allocations against Draft/Rejected/Closed POs', v_count;
  END IF;

  -- Requirement allocations must never exceed the requirement quantity.
  SELECT count(*) INTO v_count
  FROM (
    SELECT r.id, r."quantity", COALESCE(SUM(a."quantity"), 0) AS allocated
    FROM "purchaseRequirement" r
    LEFT JOIN "purchaseRequirementAllocation" a
      ON a."requirementId" = r.id
     AND a."companyId" = r."companyId"
     AND a."status" = 'Active'
    WHERE r."companyId" = v_company_id
    GROUP BY r.id, r."quantity"
  ) x
  WHERE x.allocated > x."quantity" + 0.0001;

  IF v_count > 0 THEN
    RAISE EXCEPTION 'Found % over-allocated purchase requirements', v_count;
  END IF;

  -- Requirement allocations must never exceed their PO line quantity.
  SELECT count(*) INTO v_count
  FROM (
    SELECT a."purchaseOrderLineId", pol."purchaseQuantity",
           COALESCE(SUM(a."quantity"), 0) AS allocated
    FROM "purchaseRequirementAllocation" a
    JOIN "purchaseOrderLine" pol
      ON pol.id = a."purchaseOrderLineId"
     AND pol."companyId" = a."companyId"
    WHERE a."companyId" = v_company_id
      AND a."status" = 'Active'
    GROUP BY a."purchaseOrderLineId", pol."purchaseQuantity"
  ) x
  WHERE x.allocated > x."purchaseQuantity" + 0.0001;

  IF v_count > 0 THEN
    RAISE EXCEPTION 'Found % purchase order lines over-allocated by requirements', v_count;
  END IF;

  -- Requirement status should agree with active allocation quantity, except
  -- for manually Closed/Cancelled rows.
  SELECT count(*) INTO v_count
  FROM "purchaseRequirement" r
  LEFT JOIN (
    SELECT "requirementId", SUM("quantity") AS allocated
    FROM "purchaseRequirementAllocation"
    WHERE "companyId" = v_company_id
      AND "status" = 'Active'
    GROUP BY "requirementId"
  ) a ON a."requirementId" = r.id
  WHERE r."companyId" = v_company_id
    AND r."status" NOT IN ('Closed', 'Cancelled')
    AND r."status"::text <> CASE
      WHEN COALESCE(a.allocated, 0) <= 0 THEN 'Open'
      WHEN COALESCE(a.allocated, 0) < r."quantity" THEN 'Partially Ordered'
      ELSE 'Ordered'
    END;

  IF v_count > 0 THEN
    RAISE EXCEPTION 'Found % purchase requirements whose status does not match allocations', v_count;
  END IF;

  RAISE NOTICE 'MRP/purchasing integrity checks passed for company %', v_company_id;
END $$;
