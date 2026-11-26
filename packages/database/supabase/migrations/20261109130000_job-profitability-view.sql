CREATE OR REPLACE VIEW "jobProfitability" WITH (security_invoker = true) AS
SELECT
  j.id,
  j."companyId",
  j."jobId",
  j.status,
  j."itemId",
  i."readableIdWithRevision" AS "itemReadableId",
  j."salesOrderId",
  so."salesOrderId" AS "salesOrderReadableId",
  j."quantity",
  j."dueDate",
  j."completedDate",
  COALESCE(sol."saleQuantity", 0) AS "salesQuantity",
  COALESCE(sol."unitPrice", 0) AS "unitPrice",
  COALESCE(sol."saleQuantity", 0) * COALESCE(sol."unitPrice", 0) AS "salesOrderValue",
  COALESCE(SUM(jl.amount) FILTER (WHERE jl.amount > 0), 0) AS "actualCost",
  COALESCE(SUM(jl.amount), 0) AS "wipBalance",
  COALESCE(sol."saleQuantity", 0) * COALESCE(sol."unitPrice", 0)
    - COALESCE(SUM(jl.amount) FILTER (WHERE jl.amount > 0), 0) AS "grossMargin"
FROM "job" j
JOIN "item" i ON i.id = j."itemId" AND i."companyId" = j."companyId"
LEFT JOIN "accountDefault" ad ON ad."companyId" = j."companyId"
LEFT JOIN "journalLine" jl
  ON jl."documentId" = j.id
 AND jl."companyId" = j."companyId"
 AND jl."accountId" = ad."workInProgressAccount"
LEFT JOIN "journal" jn
  ON jn.id = jl."journalId"
 AND jn."status" IN ('Posted', 'Reversed')
LEFT JOIN "salesOrder" so
  ON so.id = j."salesOrderId"
 AND so."companyId" = j."companyId"
LEFT JOIN "salesOrderLine" sol
  ON sol.id = j."salesOrderLineId"
 AND sol."companyId" = j."companyId"
GROUP BY
  j.id,
  j."companyId",
  j."jobId",
  j.status,
  j."itemId",
  i."readableIdWithRevision",
  j."salesOrderId",
  so."salesOrderId",
  j."quantity",
  j."dueDate",
  j."completedDate",
  sol."saleQuantity",
  sol."unitPrice";

GRANT SELECT ON "public"."jobProfitability" TO authenticated;
