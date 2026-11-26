-- Reset Carbon transactional data for one company.
--
-- Usage:
--   psql -v company_id='<company id>' -f scripts/db/reset-company-transactions.sql
--
-- This is intentionally company-scoped: it uses DELETE, not TRUNCATE, so it
-- cannot accidentally remove another company's data. Master data is preserved.
\set ON_ERROR_STOP on

BEGIN;

DELETE FROM "purchaseRequirementAllocation" WHERE "companyId" = :'company_id';
DELETE FROM "purchaseRequirement" WHERE "companyId" = :'company_id';

DELETE FROM "mrpTraceCheck" WHERE "companyId" = :'company_id';
DELETE FROM "mrpTraceEdge" WHERE "companyId" = :'company_id';
DELETE FROM "mrpTraceMaterial" WHERE "companyId" = :'company_id';
DELETE FROM "mrpTraceNode" WHERE "companyId" = :'company_id';
DELETE FROM "mrpTraceRun" WHERE "companyId" = :'company_id';
DELETE FROM "mrpAllocation" WHERE "companyId" = :'company_id';
DELETE FROM "mrpRun" WHERE "companyId" = :'company_id';

DELETE FROM "purchaseInvoice" WHERE "companyId" = :'company_id';
DELETE FROM "receipt" WHERE "companyId" = :'company_id';
DELETE FROM "purchaseOrder" WHERE "companyId" = :'company_id';

DELETE FROM "salesInvoice" WHERE "companyId" = :'company_id';
DELETE FROM "shipment" WHERE "companyId" = :'company_id';
DELETE FROM "job" WHERE "companyId" = :'company_id';
DELETE FROM "salesOrder" WHERE "companyId" = :'company_id';

DELETE FROM "stockTransfer" WHERE "companyId" = :'company_id';
DELETE FROM "warehouseTransfer" WHERE "companyId" = :'company_id';
DELETE FROM "itemLedger" WHERE "companyId" = :'company_id';

DELETE FROM "demandActual" WHERE "companyId" = :'company_id';
DELETE FROM "demandForecast" WHERE "companyId" = :'company_id';
DELETE FROM "supplyActual" WHERE "companyId" = :'company_id';
DELETE FROM "supplyForecast" WHERE "companyId" = :'company_id';
DELETE FROM "u8WorkOrder" WHERE "companyId" = :'company_id';

UPDATE "sequence"
SET next = 0
WHERE "companyId" = :'company_id'
  AND "table" IN ('job', 'purchaseOrder', 'salesOrder', 'receipt', 'purchaseInvoice', 'salesInvoice', 'shipment', 'stockTransfer', 'warehouseTransfer');

ALTER SEQUENCE IF EXISTS purchase_requirement_seq RESTART WITH 1;

COMMIT;

\echo 'Carbon transactional data reset for company ' :company_id
