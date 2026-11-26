CREATE OR REPLACE VIEW "jobWipAging" WITH (security_invoker = true) AS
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
  COALESCE(SUM(jl.amount), 0) AS "wipBalance",
  MIN(jn."postingDate") AS "firstPostingDate",
  MAX(jn."postingDate") AS "lastPostingDate",
  CASE
    WHEN MAX(jn."postingDate") IS NULL THEN NULL
    ELSE CURRENT_DATE - MAX(jn."postingDate")
  END AS "ageDays"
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
  j."completedDate";

GRANT SELECT ON "public"."jobWipAging" TO authenticated;
