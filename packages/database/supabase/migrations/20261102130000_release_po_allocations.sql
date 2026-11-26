-- Release open MRP allocations that point at a purchase order's lines.
-- Closing a purchase order must give its unfulfilled demand back to MRP; the
-- allocation rows otherwise keep a production job looking "fully covered" even
-- though the supply document is closed.
CREATE OR REPLACE FUNCTION release_mrp_allocations_for_purchase_order(
  p_purchase_order_id TEXT,
  p_user_id TEXT
) RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_total NUMERIC := 0;
BEGIN
  WITH updated AS (
    UPDATE "mrpAllocation" a
       SET status = 'Released'::"mrpAllocationStatus",
           "updatedBy" = p_user_id,
           "updatedAt" = NOW()
     WHERE a."sourceType" = 'Purchase Order'
       AND a."sourceId" IN (
         SELECT id FROM "purchaseOrderLine"
          WHERE "purchaseOrderId" = p_purchase_order_id
       )
       AND a.status IN ('Open', 'Partially Consumed')
    RETURNING a."allocatedQuantity" - a."consumedQuantity" AS released
  )
  SELECT COALESCE(SUM(released), 0) INTO v_total FROM updated;

  RETURN v_total;
END;
$$;

GRANT EXECUTE ON FUNCTION release_mrp_allocations_for_purchase_order(TEXT, TEXT) TO authenticated, service_role;
