-- Migration: normalize part.id to the item readableId.
--
-- Canonical convention: part.id = item.readableId (upsertPart, parts view,
-- get_part_details, bulk delete, archive restore). Whole-BOM imports briefly
-- wrote item UUIDs, making those rows invisible and unclickable.
--
-- Renames UUID-style rows to the readableId, merging into an existing
-- readableId row when both exist, then recreates the parts view and
-- get_part_details with readableId joins. Orphan rows are left untouched.
-- Migration: normalize part.id to the item readableId.
--
-- The canonical convention in this app is part.id = item.readableId: upsertPart,
-- the parts view, get_part_details, bulk delete and archive restore all rely on
-- it. Whole-BOM imports briefly wrote the item UUID instead, so rows created that
-- way were invisible in the list and could not open their detail page.
--
-- This migration renames UUID-style rows to the readableId (merging into an
-- existing readableId row when both exist), then recreates the parts view and
-- get_part_details with readableId joins. Rows whose item no longer exists are
-- left untouched.

BEGIN;

-- 1) Merge customFields/tags from UUID-style rows into their readableId sibling
WITH uuid_rows AS (
  SELECT
    p.id AS uuid_id,
    p."companyId",
    p."customFields" AS uuid_custom_fields,
    p.tags AS uuid_tags,
    i."readableId" AS code_id
  FROM part p
  JOIN item i
    ON i.id = p.id
   AND i."companyId" = p."companyId"
  WHERE p.id <> i."readableId"
),
dups AS (
  SELECT u.*
  FROM uuid_rows u
  JOIN part c
    ON c.id = u.code_id
   AND c."companyId" = u."companyId"
)
UPDATE part c
SET "customFields" = coalesce(c."customFields", '{}'::jsonb) || coalesce(d.uuid_custom_fields, '{}'::jsonb),
    tags = ARRAY(
      SELECT DISTINCT t
      FROM unnest(coalesce(c.tags, '{}'::text[]) || coalesce(d.uuid_tags, '{}'::text[])) AS t
    ),
    "updatedAt" = now()
FROM dups d
WHERE c.id = d.code_id
  AND c."companyId" = d."companyId";

-- 2) Delete the merged UUID-style rows
WITH uuid_rows AS (
  SELECT p.id AS uuid_id, p."companyId", i."readableId" AS code_id
  FROM part p
  JOIN item i
    ON i.id = p.id
   AND i."companyId" = p."companyId"
  WHERE p.id <> i."readableId"
),
dups AS (
  SELECT u.*
  FROM uuid_rows u
  JOIN part c
    ON c.id = u.code_id
   AND c."companyId" = u."companyId"
)
DELETE FROM part p
USING dups d
WHERE p.id = d.uuid_id
  AND p."companyId" = d."companyId";

-- 3) Rename the remaining UUID-style rows to the readableId
WITH uuid_rows AS (
  SELECT p.id AS uuid_id, p."companyId", i."readableId" AS code_id
  FROM part p
  JOIN item i
    ON i.id = p.id
   AND i."companyId" = p."companyId"
  WHERE p.id <> i."readableId"
)
UPDATE part p
SET id = u.code_id,
    "updatedAt" = now()
FROM uuid_rows u
WHERE p.id = u.uuid_id
  AND p."companyId" = u."companyId";

COMMIT;

DROP VIEW IF EXISTS "parts";
CREATE VIEW "parts" WITH (SECURITY_INVOKER=true) AS
 WITH latest_items AS (
         SELECT DISTINCT ON (i."readableId", i."companyId") i.id,
            i."readableId",
            i.name,
            i.description,
            i.type,
            i."replenishmentSystem",
            i."defaultMethodType",
            i."itemTrackingType",
            i."unitOfMeasureCode",
            i.active,
            i."companyId",
            i."createdBy",
            i."createdAt",
            i."updatedBy",
            i."updatedAt",
            i.assignee,
            i."modelUploadId",
            i."thumbnailPath",
            i.notes,
            i."trackingMethod",
            i.revision,
            i."readableIdWithRevision",
            i."requiresInspection",
            i."sourcingType",
            mu.id AS "modelUploadId",
            mu."modelPath",
            mu."thumbnailPath" AS "modelThumbnailPath",
            mu.name AS "modelName",
            mu.size AS "modelSize"
           FROM (item i
             LEFT JOIN "modelUpload" mu ON ((mu.id = i."modelUploadId")))
          WHERE (i.type = 'Part'::"itemType")
          ORDER BY i."readableId", i."companyId",
                CASE
                    WHEN ((i.revision = '0'::text) OR (i.revision = ''::text) OR (i.revision IS NULL)) THEN 0
                    ELSE 1
                END DESC, i."createdAt" DESC NULLS LAST
        ), item_revisions AS (
         SELECT i."readableId",
            i."companyId",
            json_agg(json_build_object('id', i.id, 'revision', i.revision, 'name', i.name, 'description', i.description, 'active', i.active, 'createdAt', i."createdAt") ORDER BY
                CASE
                    WHEN ((i.revision = '0'::text) OR (i.revision = ''::text) OR (i.revision IS NULL)) THEN 0
                    ELSE 1
                END, i."createdAt") AS revisions
           FROM item i
          WHERE (i.type = 'Part'::"itemType")
          GROUP BY i."readableId", i."companyId"
        )
 SELECT li.active,
    li.assignee,
    li."defaultMethodType",
    li."sourcingType",
    li.description,
    li."itemTrackingType",
    li.name,
    li."replenishmentSystem",
    li."unitOfMeasureCode",
    li.notes,
    li.revision,
    li."readableId",
    li."readableIdWithRevision",
    li.id,
    li."companyId",
        CASE
            WHEN ((li."thumbnailPath" IS NULL) AND (li."modelThumbnailPath" IS NOT NULL)) THEN li."modelThumbnailPath"
            ELSE li."thumbnailPath"
        END AS "thumbnailPath",
    li."modelPath",
    li."modelName",
    li."modelSize",
    ps."supplierIds",
    uom.name AS "unitOfMeasure",
    ir.revisions,
    p."customFields",
    p.tags,
    ic."itemPostingGroupId",
    ( SELECT COALESCE(jsonb_object_agg(eim.integration,
                CASE
                    WHEN (eim.metadata IS NOT NULL) THEN eim.metadata
                    ELSE to_jsonb(eim."externalId")
                END) FILTER (WHERE ((eim."externalId" IS NOT NULL) OR (eim.metadata IS NOT NULL))), '{}'::jsonb) AS "coalesce"
           FROM "externalIntegrationMapping" eim
          WHERE ((eim."entityType" = 'item'::text) AND (eim."entityId" = li.id))) AS "externalId",
    p."kmaCode",
    p.wt,
    p.matl,
    li."createdBy",
    li."createdAt",
    li."updatedBy",
    li."updatedAt"
   FROM (((((part p
     JOIN latest_items li(id, "readableId", name, description, type, "replenishmentSystem", "defaultMethodType", "itemTrackingType", "unitOfMeasureCode", active, "companyId", "createdBy", "createdAt", "updatedBy", "updatedAt", assignee, "modelUploadId", "thumbnailPath", notes, "trackingMethod", revision, "readableIdWithRevision", "requiresInspection", "sourcingType", "modelUploadId_1", "modelPath", "modelThumbnailPath", "modelName", "modelSize") ON ((((li.id = p.id) OR (li."readableId" = p.id)) AND (li."companyId" = p."companyId"))))
     LEFT JOIN item_revisions ir ON ((((ir."readableId" = p.id) OR (ir."readableId" = li."readableId")) AND (ir."companyId" = p."companyId"))))
     LEFT JOIN ( SELECT ps_1."itemId",
            ps_1."companyId",
            string_agg(ps_1."supplierPartId", ','::text) AS "supplierIds"
           FROM "supplierPart" ps_1
          GROUP BY ps_1."itemId", ps_1."companyId") ps ON (((ps."itemId" = li.id) AND (ps."companyId" = li."companyId"))))
     LEFT JOIN "unitOfMeasure" uom ON (((uom.code = li."unitOfMeasureCode") AND (uom."companyId" = li."companyId"))))
     LEFT JOIN "itemCost" ic ON ((ic."itemId" = li.id)));;

CREATE OR REPLACE FUNCTION public.get_part_details(item_id text)
 RETURNS TABLE(active boolean, assignee text, "defaultMethodType" "methodType", description text, "itemTrackingType" "itemTrackingType", "requiresInspection" boolean, name text, "replenishmentSystem" "itemReplenishmentSystem", "unitOfMeasureCode" text, notes jsonb, "thumbnailPath" text, "modelId" text, "modelPath" text, "modelName" text, "modelSize" bigint, id text, "companyId" text, "unitOfMeasure" text, "readableId" text, revision text, "readableIdWithRevision" text, revisions json, "customFields" jsonb, tags text[], "itemPostingGroupId" text, "createdBy" text, "createdAt" timestamp with time zone, "updatedBy" text, "updatedAt" timestamp with time zone)
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_readable_id TEXT;
  v_company_id TEXT;
BEGIN
  SELECT i."readableId", i."companyId" INTO v_readable_id, v_company_id
  FROM "item" i
  WHERE i.id = item_id;

  RETURN QUERY
  WITH item_revisions AS (
    SELECT
      json_agg(
        json_build_object(
          'id', i.id,
          'revision', i."revision",
          'methodType', i."defaultMethodType",
          'type', i."type"
        ) ORDER BY
          i."createdAt" DESC
      ) as "revisions"
    FROM "item" i
    WHERE i."readableId" = v_readable_id
    AND i."companyId" = v_company_id
  )
  SELECT
    i."active",
    i."assignee",
    i."defaultMethodType",
    i."description",
    i."itemTrackingType",
    i."requiresInspection",
    i."name",
    i."replenishmentSystem",
    i."unitOfMeasureCode",
    i."notes",
    CASE
      WHEN i."thumbnailPath" IS NULL AND mu."thumbnailPath" IS NOT NULL THEN mu."thumbnailPath"
      ELSE i."thumbnailPath"
    END as "thumbnailPath",
    mu.id as "modelId",
    mu."modelPath",
    mu."name" as "modelName",
    mu."size" as "modelSize",
    i."id",
    i."companyId",
    uom.name as "unitOfMeasure",
    i."readableId",
    i."revision",
    i."readableIdWithRevision",
    ir."revisions",
    p."customFields",
    p."tags",
    ic."itemPostingGroupId",
    i."createdBy",
    i."createdAt",
    i."updatedBy",
    i."updatedAt"
  FROM "part" p
  LEFT JOIN "item" i ON i."readableId" = p."id" AND i."companyId" = p."companyId"
  LEFT JOIN item_revisions ir ON true
  LEFT JOIN (
    SELECT
      ps."itemId",
      string_agg(ps."supplierPartId", ',') AS "supplierIds"
    FROM "supplierPart" ps
    GROUP BY ps."itemId"
  ) ps ON ps."itemId" = i.id
  LEFT JOIN "modelUpload" mu ON mu.id = i."modelUploadId"
  LEFT JOIN "unitOfMeasure" uom ON uom.code = i."unitOfMeasureCode" AND uom."companyId" = i."companyId"
  LEFT JOIN "itemCost" ic ON ic."itemId" = i.id
  WHERE i."id" = item_id;
END;
$function$;;
