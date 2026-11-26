-- Allow a purchase order to be raised before its supplier is known.
--
-- Buying suggestions come from jobs (job materials -> Create) and from
-- purchasing planning. Requiring a supplier at creation time blocks the case
-- where the buyer wants to place the demand first and choose the supplier when
-- reviewing the order, which is how the purchasing team works: the order is
-- created with the supplier blank and assigned inside the purchase order
-- afterwards.
--
-- The purchaseOrders view already LEFT JOINs supplier, insertPurchaseOrder is
-- made null-safe for the supplier interaction, payment and shipping lookups, and
-- the purchase order properties panel can set supplierId later.
--
-- supplierInteractionId is created per supplier, so it is nullable as well: an
-- order without a supplier has no interaction record until the supplier is
-- assigned.

ALTER TABLE "purchaseOrder"
  ALTER COLUMN "supplierId" DROP NOT NULL,
  ALTER COLUMN "supplierInteractionId" DROP NOT NULL;
