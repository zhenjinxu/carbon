-- Migration: fix the "parts" view for rows whose part.id is the item UUID.
--
-- The view joined part.id to item.readableId. Legacy/U8 rows stored the code in
-- part.id, but whole-BOM imports store item.id, so freshly imported parts were
-- written successfully yet invisible in the parts list. Accept both forms.
-- Fix: "part".id is the item UUID for newly imported rows, but this view joined
-- part.id to item."readableId", so whole-BOM imports were invisible in the list.
-- Accept both conventions (legacy code ids and item UUIDs).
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
     JOIN latest_items li(id, "readableId", name, description, type, "replenishmentSystem", "defaultMethodType", "itemTrackingType", "unitOfMeasureCode", active, "companyId", "createdBy", "createdAt", "updatedBy", "updatedAt", assignee, "modelUploadId", "thumbnailPath", notes, "trackingMethod", revision, "readableIdWithRevision", "requiresInspection", "sourcingType", "modelUploadId_1", "modelPath", "modelThumbnailPath", "modelName", "modelSize") ON (((li.id = p.id OR li."readableId" = p.id) AND (li."companyId" = p."companyId"))))
     LEFT JOIN item_revisions ir ON (((ir."readableId" = p.id OR ir."readableId" = li."readableId") AND (ir."companyId" = p."companyId"))))
     LEFT JOIN ( SELECT ps_1."itemId",
            ps_1."companyId",
            string_agg(ps_1."supplierPartId", ','::text) AS "supplierIds"
           FROM "supplierPart" ps_1
          GROUP BY ps_1."itemId", ps_1."companyId") ps ON (((ps."itemId" = li.id) AND (ps."companyId" = li."companyId"))))
     LEFT JOIN "unitOfMeasure" uom ON (((uom.code = li."unitOfMeasureCode") AND (uom."companyId" = li."companyId"))))
     LEFT JOIN "itemCost" ic ON ((ic."itemId" = li.id)));;
