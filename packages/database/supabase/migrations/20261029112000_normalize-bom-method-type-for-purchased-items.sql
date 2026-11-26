-- The whole-machine BOM import stamped `methodMaterial.methodType` from the
-- spreadsheet classification at import time. When the item is later classified
-- as a purchased item (replenishmentSystem = 'Buy'), the BOM rows kept
-- 'Make to Order' and the BOM tree rendered the part as manufactured.
--
-- Normalize the stale rows to the item's current default method type and
-- archive empty draft make methods of purchased items.

UPDATE "methodMaterial" mm
   SET "methodType" = i."defaultMethodType",
       "updatedAt" = NOW()
  FROM item i
 WHERE i.id = mm."itemId"
   AND i."replenishmentSystem" = 'Buy'
   AND mm."methodType" = 'Make to Order'
   AND i."defaultMethodType" <> 'Make to Order';

-- A purchased item should not keep an active (empty) make method.
UPDATE "makeMethod" m
   SET status = 'Archived',
       "updatedAt" = NOW()
  FROM item i
 WHERE i.id = m."itemId"
   AND i."replenishmentSystem" = 'Buy'
   AND m.status <> 'Archived'
   AND NOT EXISTS (
     SELECT 1 FROM "methodMaterial" mm WHERE mm."makeMethodId" = m.id
   )
   AND NOT EXISTS (
     SELECT 1 FROM "methodOperation" mo WHERE mo."makeMethodId" = m.id
   );
