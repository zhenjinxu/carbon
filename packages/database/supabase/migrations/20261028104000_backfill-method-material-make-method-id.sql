-- Point Make-to-Order BOM rows at their component's make method.
--
-- Job creation copies a component's routing through
-- `methodMaterial.materialMakeMethodId`; without it the job gets a make method
-- shell and no jobOperation rows, so releasing a multi-level job fails with
-- "assemblies have no operations" even though the component routing exists.
--
-- Root cause of the gaps: the U8 BOM import only wrote the link when the
-- component had its own U8 BOM (scripts/lib/u8-bom-carbon.cjs), while Carbon
-- creates a make method for every item. The importer is fixed separately; this
-- repairs the rows already imported.
--
-- Idempotent: only rows whose link is still NULL and whose component has a
-- usable (non-archived) make method are touched.

UPDATE "methodMaterial" AS mm
SET "materialMakeMethodId" = (
      SELECT cm.id
      FROM "makeMethod" cm
      WHERE cm."itemId" = mm."itemId"
        AND cm.status <> 'Archived'
      ORDER BY
        CASE WHEN cm.status = 'Active' THEN 0 ELSE 1 END,
        cm.version DESC,
        cm."createdAt" DESC
      LIMIT 1
    ),
    "updatedAt" = now()
WHERE mm."methodType" = 'Make to Order'
  AND mm."materialMakeMethodId" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "makeMethod" cm
    WHERE cm."itemId" = mm."itemId"
      AND cm.status <> 'Archived'
  );

-- Fail instead of silently leaving rows that would break job release again.
DO $$
DECLARE
  v_remaining INTEGER;
BEGIN
  SELECT count(*) INTO v_remaining
  FROM "methodMaterial" mm
  WHERE mm."methodType" = 'Make to Order'
    AND mm."materialMakeMethodId" IS NULL
    AND EXISTS (
      SELECT 1
      FROM "makeMethod" cm
      WHERE cm."itemId" = mm."itemId"
        AND cm.status <> 'Archived'
    );

  IF v_remaining > 0 THEN
    RAISE EXCEPTION
      'Make-to-Order BOM rows still missing materialMakeMethodId: %', v_remaining;
  END IF;
END;
$$;
