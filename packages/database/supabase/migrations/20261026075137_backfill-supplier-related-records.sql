-- Restore the standard supplier related rows that the supplier insert
-- interceptor (sync_create_supplier_entries) creates.
--
-- Suppliers can exist without these rows when they were imported directly, or
-- when the event-system AFTER ROW interceptors were missing while they were
-- created. Carbon reads supplier payment/shipping/tax configuration as optional,
-- but downstream purchasing, invoicing and supplier settings screens expect the
-- row to exist, so backfill the gaps.
--
-- Existing configuration is preserved: only missing rows are inserted, and the
-- values match what sync_create_supplier_entries writes.

INSERT INTO "supplierPayment" ("supplierId", "invoiceSupplierId", "companyId")
SELECT supplier.id, supplier.id, supplier."companyId"
FROM "supplier"
WHERE NOT EXISTS (
  SELECT 1
  FROM "supplierPayment" existing
  WHERE existing."supplierId" = supplier.id
);

INSERT INTO "supplierShipping" ("supplierId", "shippingSupplierId", "companyId")
SELECT supplier.id, supplier.id, supplier."companyId"
FROM "supplier"
WHERE NOT EXISTS (
  SELECT 1
  FROM "supplierShipping" existing
  WHERE existing."supplierId" = supplier.id
);

INSERT INTO "supplierTax" ("supplierId", "companyId")
SELECT supplier.id, supplier."companyId"
FROM "supplier"
WHERE NOT EXISTS (
  SELECT 1
  FROM "supplierTax" existing
  WHERE existing."supplierId" = supplier.id
);
