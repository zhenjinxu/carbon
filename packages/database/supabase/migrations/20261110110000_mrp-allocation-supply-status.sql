-- Purchase order status is part of supply validity.
--
-- MRP only treats Planned / To Receive / To Receive and Invoice POs as open
-- supply (see openPurchaseOrderLines). When a PO is edited back to Draft,
-- rejected, closed, or otherwise leaves that set, its mrpAllocation rows must
-- be released; otherwise jobs keep looking "covered" by a document that MRP
-- will not count.

CREATE OR REPLACE FUNCTION public.release_mrp_allocations_on_po_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW."status"::text NOT IN (
    'Planned',
    'To Receive',
    'To Receive and Invoice'
  ) THEN
    PERFORM public.release_mrp_allocations_for_purchase_order(
      NEW."id",
      NULL
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS release_mrp_allocations_on_po_status ON "purchaseOrder";
CREATE TRIGGER release_mrp_allocations_on_po_status
AFTER UPDATE OF "status" ON "purchaseOrder"
FOR EACH ROW
EXECUTE FUNCTION public.release_mrp_allocations_on_po_status();

CREATE OR REPLACE FUNCTION public.release_mrp_allocations_on_po_line_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE "mrpAllocation"
     SET "status" = 'Released',
         "updatedAt" = NOW()
   WHERE "sourceType" = 'Purchase Order'
     AND "sourceId" = OLD."id"
     AND "status" IN ('Open', 'Partially Consumed');

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS release_mrp_allocations_on_po_line_delete ON "purchaseOrderLine";
CREATE TRIGGER release_mrp_allocations_on_po_line_delete
AFTER DELETE ON "purchaseOrderLine"
FOR EACH ROW
EXECUTE FUNCTION public.release_mrp_allocations_on_po_line_delete();

-- One-time reconciliation helper. Called explicitly after deployment, not
-- from the trigger, so the cleanup can be audited and counted.
CREATE OR REPLACE FUNCTION public.release_invalid_mrp_allocations(
  p_user_id TEXT DEFAULT NULL
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total NUMERIC := 0;
BEGIN
  WITH updated AS (
    UPDATE "mrpAllocation" a
       SET "status" = 'Released',
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE a."sourceType" = 'Purchase Order'
       AND a."status" IN ('Open', 'Partially Consumed')
       AND a."sourceId" IN (
         SELECT pol."id"
           FROM "purchaseOrderLine" pol
           JOIN "purchaseOrder" po
             ON po."id" = pol."purchaseOrderId"
            AND po."companyId" = pol."companyId"
          WHERE po."status"::text NOT IN (
            'Planned',
            'To Receive',
            'To Receive and Invoice'
          )
       )
     RETURNING a."allocatedQuantity" - a."consumedQuantity" AS released
  )
  SELECT COALESCE(SUM(released), 0) INTO v_total FROM updated;

  RETURN v_total;
END;
$$;

GRANT EXECUTE ON FUNCTION public.release_invalid_mrp_allocations(TEXT)
  TO authenticated, service_role;
