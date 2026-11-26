CREATE OR REPLACE VIEW "controlReconciliation" WITH (security_invoker = true) AS
WITH journal_balances AS (
  SELECT
    jl."companyId",
    jl."accountId",
    SUM(jl.amount) AS "balance"
  FROM "journalLine" jl
  JOIN "journal" j ON j.id = jl."journalId"
  WHERE j.status IN ('Posted', 'Reversed')
  GROUP BY jl."companyId", jl."accountId"
),
receivable_totals AS (
  SELECT "companyId", SUM("balance") AS "total"
  FROM "receivableAging"
  GROUP BY "companyId"
),
payable_totals AS (
  SELECT "companyId", SUM("balance") AS "total"
  FROM "payableAging"
  GROUP BY "companyId"
),
wip_totals AS (
  SELECT "companyId", SUM("wipBalance") AS "total"
  FROM "jobWipAging"
  GROUP BY "companyId"
),
grni_totals AS (
  SELECT "companyId", SUM("amount") AS "total"
  FROM "grniAging"
  GROUP BY "companyId"
)
SELECT
  ad."companyId",
  'Receivables'::text AS "control",
  COALESCE(jb."balance", 0) AS "glBalance",
  COALESCE(rt."total", 0) AS "subledgerBalance",
  COALESCE(rt."total", 0) - COALESCE(jb."balance", 0) AS "variance"
FROM "accountDefault" ad
LEFT JOIN journal_balances jb
  ON jb."companyId" = ad."companyId"
 AND jb."accountId" = ad."receivablesAccount"
LEFT JOIN receivable_totals rt ON rt."companyId" = ad."companyId"

UNION ALL

SELECT
  ad."companyId",
  'Payables'::text,
  -COALESCE(jb."balance", 0),
  COALESCE(pt."total", 0),
  COALESCE(pt."total", 0) + COALESCE(jb."balance", 0)
FROM "accountDefault" ad
LEFT JOIN journal_balances jb
  ON jb."companyId" = ad."companyId"
 AND jb."accountId" = ad."payablesAccount"
LEFT JOIN payable_totals pt ON pt."companyId" = ad."companyId"

UNION ALL

SELECT
  ad."companyId",
  'Work in Progress'::text,
  COALESCE(jb."balance", 0),
  COALESCE(wt."total", 0),
  COALESCE(wt."total", 0) - COALESCE(jb."balance", 0)
FROM "accountDefault" ad
LEFT JOIN journal_balances jb
  ON jb."companyId" = ad."companyId"
 AND jb."accountId" = ad."workInProgressAccount"
LEFT JOIN wip_totals wt ON wt."companyId" = ad."companyId"

UNION ALL

SELECT
  ad."companyId",
  'GRNI'::text,
  -COALESCE(jb."balance", 0),
  COALESCE(gt."total", 0),
  COALESCE(gt."total", 0) + COALESCE(jb."balance", 0)
FROM "accountDefault" ad
LEFT JOIN journal_balances jb
  ON jb."companyId" = ad."companyId"
 AND jb."accountId" = ad."goodsReceivedNotInvoicedAccount"
LEFT JOIN grni_totals gt ON gt."companyId" = ad."companyId";

GRANT SELECT ON "public"."controlReconciliation" TO authenticated;
