-- Add the raw-material BOM lines for the three legs of 193001030002
-- (支腿焊接组件H385), taken from their drawings:
--
--   19300100070002 方管L=382   304  方管 50×50×1.5  单重 0.88 kg
--   19300100060001 方管L=417   304  方管 50×50×1.5  单重 0.96 kg
--   19300100130001 支腿连接板  304  钢板 120×50×3   单重 0.14 kg
--
-- The unit weights come from the assembly drawing's parts list
-- (193001030002: 0.88 / 0.96 / 0.14). The child drawing of 19300100070002
-- states 0.65 kg, which contradicts both the assembly table and the tube
-- geometry (50×50×1.5 SUS304 = 2.31 kg/m × 0.382 m ≈ 0.88 kg), so the assembly
-- figure is used.
--
-- Raw materials are Material items (not Parts) with their shape, substance,
-- grade and size so they appear in the materials list and carry the plate
-- thickness / tube wall thickness that the parts require.

-- 1. Metric size options for the shapes involved (the global catalogue only
--    ships imperial plate/sheet sizes).
INSERT INTO "materialDimension" (id, "materialFormId", name, "isMetric", "companyId")
VALUES
  ('squaretube-50x50x1.5', 'squaretube', '50×50×1.5', TRUE, 'd8s9bh4f8gm357312pbg'),
  ('plate-3mm', 'plate', '3 mm', TRUE, 'd8s9bh4f8gm357312pbg')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    "isMetric" = EXCLUDED."isMetric";

-- 2. The raw materials themselves. Idempotent: existing readable ids are kept
--    untouched (the request is to only add what is missing).
INSERT INTO item (
  "readableId", name, description, type, "replenishmentSystem",
  "defaultMethodType", "itemTrackingType", "unitOfMeasureCode", "sourcingType",
  active, revision, "companyId", "createdBy"
)
VALUES
  (
    'SUS304-TUBE-50X50X1.5',
    'SUS304 方管-50×50×1.5',
    '按图纸 19300100070002 / 19300100060001：SUS304 方管 50×50×1.5，单重 0.88 / 0.96kg',
    'Material', 'Buy', 'Pull from Inventory', 'Inventory', 'WODI_e3187e6dd6',
    'Specified', TRUE, '0', 'd8s9bh4f8gm357312pbg',
    'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'
  ),
  (
    'SUS304-PLATE-3.0',
    'SUS304 钢板-3.0',
    '按图纸 19300100130001：SUS304 钢板 120×50×3，单重 0.14kg',
    'Material', 'Buy', 'Pull from Inventory', 'Inventory', 'WODI_e3187e6dd6',
    'Specified', TRUE, '0', 'd8s9bh4f8gm357312pbg',
    'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'
  )
ON CONFLICT ("readableId", revision, "companyId", type) DO NOTHING;

-- 3. Material attributes (shape / substance / grade / size).
INSERT INTO "material" (
  id, "materialFormId", "materialSubstanceId", "gradeId", "dimensionId",
  "companyId", "createdBy"
)
VALUES
  ('SUS304-TUBE-50X50X1.5', 'squaretube', 'stainless', 'stainless-304',
   'squaretube-50x50x1.5', 'd8s9bh4f8gm357312pbg',
   'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'),
  ('SUS304-PLATE-3.0', 'plate', 'stainless', 'stainless-304',
   'plate-3mm', 'd8s9bh4f8gm357312pbg',
   'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc')
ON CONFLICT (id, "companyId") DO UPDATE
SET "materialFormId" = EXCLUDED."materialFormId",
    "materialSubstanceId" = EXCLUDED."materialSubstanceId",
    "gradeId" = EXCLUDED."gradeId",
    "dimensionId" = EXCLUDED."dimensionId",
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now();

-- 4. BOM line per part: one raw material with the drawing's per-unit usage.
INSERT INTO "methodMaterial" (
  "makeMethodId", "itemId", "itemType", quantity, "unitOfMeasureCode",
  "methodType", "sourcingType", "companyId", "createdBy", "order",
  "storageUnitIds", "customFields"
)
SELECT
  method.id,
  material.id,
  'Material',
  usage.quantity,
  'WODI_e3187e6dd6',
  'Pull from Inventory',
  'Specified',
  'd8s9bh4f8gm357312pbg',
  'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
  1,
  '{}'::jsonb,
  jsonb_build_object('drawing', usage.drawing)
FROM (
  VALUES
    ('19300100070002', 'SUS304-TUBE-50X50X1.5', 0.88::numeric, '19300100070002.pdf'),
    ('19300100060001', 'SUS304-TUBE-50X50X1.5', 0.96::numeric, '19300100060001.pdf'),
    ('19300100130001', 'SUS304-PLATE-3.0', 0.14::numeric, '19300100130001.pdf')
) AS usage(child_readable_id, material_readable_id, quantity, drawing)
JOIN item child
  ON child."readableId" = usage.child_readable_id
 AND child."companyId" = 'd8s9bh4f8gm357312pbg'
JOIN LATERAL (
  SELECT m.id
  FROM "makeMethod" m
  WHERE m."itemId" = child.id
    AND m.status <> 'Archived'
  ORDER BY m.version DESC, m."createdAt" DESC
  LIMIT 1
) AS method ON TRUE
JOIN item material
  ON material."readableId" = usage.material_readable_id
 AND material."companyId" = 'd8s9bh4f8gm357312pbg'
WHERE NOT EXISTS (
  SELECT 1
  FROM "methodMaterial" existing
  WHERE existing."makeMethodId" = method.id
    AND existing."itemId" = material.id
);

-- 5. Fail instead of leaving a half-applied state.
DO $$
DECLARE
  v_missing_items INTEGER;
  v_missing_attributes INTEGER;
  v_missing_bom INTEGER;
BEGIN
  SELECT count(*) INTO v_missing_items
  FROM (VALUES ('SUS304-TUBE-50X50X1.5'), ('SUS304-PLATE-3.0')) AS expected(readable_id)
  WHERE NOT EXISTS (
    SELECT 1 FROM item
    WHERE item."readableId" = expected.readable_id
      AND item."companyId" = 'd8s9bh4f8gm357312pbg'
      AND item.type = 'Material'
  );

  SELECT count(*) INTO v_missing_attributes
  FROM (VALUES ('SUS304-TUBE-50X50X1.5'), ('SUS304-PLATE-3.0')) AS expected(readable_id)
  WHERE NOT EXISTS (
    SELECT 1 FROM "material"
    WHERE "material".id = expected.readable_id
      AND "material"."materialSubstanceId" = 'stainless'
      AND "material"."gradeId" = 'stainless-304'
      AND "material"."dimensionId" IS NOT NULL
  );

  SELECT count(*) INTO v_missing_bom
  FROM (VALUES
      ('19300100070002', 'SUS304-TUBE-50X50X1.5', 0.88::numeric),
      ('19300100060001', 'SUS304-TUBE-50X50X1.5', 0.96::numeric),
      ('19300100130001', 'SUS304-PLATE-3.0', 0.14::numeric)
    ) AS expected(child_readable_id, material_readable_id, quantity)
  WHERE NOT EXISTS (
    SELECT 1
    FROM "methodMaterial" mm
    JOIN "makeMethod" method ON method.id = mm."makeMethodId"
    JOIN item child ON child.id = method."itemId"
    JOIN item material ON material.id = mm."itemId"
    WHERE child."readableId" = expected.child_readable_id
      AND material."readableId" = expected.material_readable_id
      AND mm.quantity = expected.quantity
  );

  IF v_missing_items > 0 THEN
    RAISE EXCEPTION 'raw materials still missing or not Material type: %', v_missing_items;
  END IF;
  IF v_missing_attributes > 0 THEN
    RAISE EXCEPTION 'raw material attributes incomplete: %', v_missing_attributes;
  END IF;
  IF v_missing_bom > 0 THEN
    RAISE EXCEPTION 'BOM material lines missing or with wrong usage: %', v_missing_bom;
  END IF;
END;
$$;
