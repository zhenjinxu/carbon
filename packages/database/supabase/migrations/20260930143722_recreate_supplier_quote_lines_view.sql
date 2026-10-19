-- Restore the supplier quote line detail/list view for databases whose
-- migration history is current but whose restored schema is missing this
-- derived object. The ERP supplier quote line routes read this view directly.

CREATE OR REPLACE VIEW "public"."supplierQuoteLines"
WITH (SECURITY_INVOKER = true) AS
SELECT
  ql.*,
  i."readableIdWithRevision" AS "itemReadableId",
  i."type" AS "itemType",
  COALESCE(i."thumbnailPath", mu."thumbnailPath") AS "thumbnailPath",
  ic."unitCost" AS "unitCost",
  a."name" AS "accountName"
FROM "public"."supplierQuoteLine" ql
LEFT JOIN "public"."item" i ON i.id = ql."itemId"
LEFT JOIN "public"."itemCost" ic ON ic."itemId" = i.id
LEFT JOIN "public"."modelUpload" mu ON mu.id = i."modelUploadId"
LEFT JOIN "public"."account" a ON a.id = ql."accountId";

GRANT SELECT ON TABLE "public"."supplierQuoteLines" TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
