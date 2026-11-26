CREATE OR REPLACE VIEW "receivableAging" WITH (security_invoker = true) AS
SELECT
  si.id,
  si."companyId",
  si."invoiceId",
  si."customerId",
  c.name AS "customerName",
  si."postingDate",
  si."dateDue",
  si."balance",
  si."currencyCode",
  CASE
    WHEN si."dateDue" IS NULL THEN NULL
    ELSE CURRENT_DATE - si."dateDue"
  END AS "daysOverdue",
  CASE
    WHEN si."dateDue" IS NULL THEN 'Current'
    WHEN CURRENT_DATE <= si."dateDue" THEN 'Current'
    WHEN CURRENT_DATE - si."dateDue" <= 30 THEN '1-30'
    WHEN CURRENT_DATE - si."dateDue" <= 60 THEN '31-60'
    WHEN CURRENT_DATE - si."dateDue" <= 90 THEN '61-90'
    ELSE '90+'
  END AS "bucket"
FROM "salesInvoice" si
JOIN "customer" c ON c.id = si."customerId" AND c."companyId" = si."companyId"
WHERE si."balance" > 0
  AND si.status NOT IN ('Draft', 'Voided', 'Paid');

CREATE OR REPLACE VIEW "payableAging" WITH (security_invoker = true) AS
SELECT
  pi.id,
  pi."companyId",
  pi."invoiceId",
  pi."supplierId",
  s.name AS "supplierName",
  pi."postingDate",
  pi."dateDue",
  pi."balance",
  pi."currencyCode",
  CASE
    WHEN pi."dateDue" IS NULL THEN NULL
    ELSE CURRENT_DATE - pi."dateDue"
  END AS "daysOverdue",
  CASE
    WHEN pi."dateDue" IS NULL THEN 'Current'
    WHEN CURRENT_DATE <= pi."dateDue" THEN 'Current'
    WHEN CURRENT_DATE - pi."dateDue" <= 30 THEN '1-30'
    WHEN CURRENT_DATE - pi."dateDue" <= 60 THEN '31-60'
    WHEN CURRENT_DATE - pi."dateDue" <= 90 THEN '61-90'
    ELSE '90+'
  END AS "bucket"
FROM "purchaseInvoice" pi
JOIN "supplier" s ON s.id = pi."supplierId" AND s."companyId" = pi."companyId"
WHERE pi."balance" > 0
  AND pi.status NOT IN ('Draft', 'Voided', 'Paid');

CREATE OR REPLACE VIEW "grniAging" WITH (security_invoker = true) AS
SELECT
  po.id,
  po."companyId",
  po."purchaseOrderId",
  po."supplierId",
  s.name AS "supplierName",
  pol.id AS "purchaseOrderLineId",
  pol."itemId",
  i."readableIdWithRevision" AS "itemReadableId",
  po."orderDate",
  pol."quantityReceived",
  pol."quantityInvoiced",
  GREATEST(pol."quantityReceived" - pol."quantityInvoiced", 0) AS "quantityOpen",
  COALESCE(pol."unitPrice", 0) AS "unitPrice",
  GREATEST(pol."quantityReceived" - pol."quantityInvoiced", 0)
    * COALESCE(pol."unitPrice", 0) AS "amount",
  CASE
    WHEN po."orderDate" IS NULL THEN NULL
    ELSE CURRENT_DATE - po."orderDate"
  END AS "ageDays",
  CASE
    WHEN po."orderDate" IS NULL THEN 'Current'
    WHEN CURRENT_DATE - po."orderDate" <= 30 THEN '0-30'
    WHEN CURRENT_DATE - po."orderDate" <= 60 THEN '31-60'
    WHEN CURRENT_DATE - po."orderDate" <= 90 THEN '61-90'
    ELSE '90+'
  END AS "bucket"
FROM "purchaseOrderLine" pol
JOIN "purchaseOrder" po ON po.id = pol."purchaseOrderId" AND po."companyId" = pol."companyId"
JOIN "supplier" s ON s.id = po."supplierId" AND s."companyId" = po."companyId"
LEFT JOIN "item" i ON i.id = pol."itemId" AND i."companyId" = pol."companyId"
WHERE GREATEST(pol."quantityReceived" - pol."quantityInvoiced", 0) > 0
  AND po.status NOT IN ('Draft', 'Closed', 'Completed');

GRANT SELECT ON "public"."receivableAging" TO authenticated;
GRANT SELECT ON "public"."payableAging" TO authenticated;
GRANT SELECT ON "public"."grniAging" TO authenticated;
