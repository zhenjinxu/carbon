-- Add raw-material BOM lines for the lowest-level machined parts of
-- 1930010001 (辊筒输送机L622.3-W533-H600).
--
-- Scope: leaf parts whose readable id starts with "19" and is 14 characters long
-- (same as 19300100070002). Nine of them had no BOM; the three legs of
-- 193001030002 (19300100060001 / 19300100070002 / 19300100130001) already have
-- one and are skipped. 19300100120001 小铝轨护栏 is a purchased item ("外购利来,
-- 型号921, 编码320204040040" on its drawing), not a machined part, so it is not
-- given a raw-material line.
--
-- Sources (item notes from the drawing import + the assembly drawings
-- 193001010001 / 193001020001 / 193001040001, which list 材料 and 单重):
--
--   19300100010001 骨架板左L=622.3      304  板 3.0  2.55 kg
--   19300100020001 骨架板右L=622.3      304  板 3.0  2.42 kg
--   19300100030001 上链条护罩L=622.3    304  板 2.0  1.23 kg
--   19300100040001 下链条护罩L=622.3    304  板 2.0  0.89 kg
--   19300100080001 电机固定底板         304  板 3.0  4.77 kg
--   19300100090001 电机固定底板加强板   304  板 3.0  0.20 kg
--   19300100100001 电机固定侧板         304  板 3.0  2.61 kg
--   19300100110001 护栏调节杆L=220      304  光圆 Φ12 0.19 kg
--
-- Plate thickness was read from each drawing's section view (3 / 2 mm) and the
-- rod size from the parts list specification (SUS304光圆-φ12).

-- 1. Metric size options that are still missing from the catalogue.
INSERT INTO "materialDimension" (id, "materialFormId", name, "isMetric", "companyId")
VALUES
  ('plate-2mm', 'plate', '2 mm', TRUE, 'd8s9bh4f8gm357312pbg'),
  ('roundbar-12mm', 'roundbar', 'Φ12', TRUE, 'd8s9bh4f8gm357312pbg')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    "isMetric" = EXCLUDED."isMetric";

-- 2. Raw materials that do not exist yet (SUS304-PLATE-3.0 already exists and is
--    reused).
INSERT INTO item (
  "readableId", name, description, type, "replenishmentSystem",
  "defaultMethodType", "itemTrackingType", "unitOfMeasureCode", "sourcingType",
  active, revision, "companyId", "createdBy"
)
VALUES
  (
    'SUS304-PLATE-2.0',
    'SUS304 钢板-2.0',
    '按图纸 19300100030001 / 19300100040001：SUS304 钢板 2mm，单重 1.23 / 0.89kg',
    'Material', 'Buy', 'Pull from Inventory', 'Inventory', 'WODI_e3187e6dd6',
    'Specified', TRUE, '0', 'd8s9bh4f8gm357312pbg',
    'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'
  ),
  (
    'SUS304-ROD-12',
    'SUS304 光圆-Φ12',
    '按图纸 19300100110001：SUS304 光圆 Φ12，长 220mm，单重 0.19kg（ERP 370301010012）',
    'Material', 'Buy', 'Pull from Inventory', 'Inventory', 'WODI_e3187e6dd6',
    'Specified', TRUE, '0', 'd8s9bh4f8gm357312pbg',
    'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'
  )
ON CONFLICT ("readableId", revision, "companyId", type) DO NOTHING;

-- 3. Material attributes.
INSERT INTO "material" (
  id, "materialFormId", "materialSubstanceId", "gradeId", "dimensionId",
  "companyId", "createdBy"
)
VALUES
  ('SUS304-PLATE-2.0', 'plate', 'stainless', 'stainless-304', 'plate-2mm',
   'd8s9bh4f8gm357312pbg', 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'),
  ('SUS304-ROD-12', 'roundbar', 'stainless', 'stainless-304', 'roundbar-12mm',
   'd8s9bh4f8gm357312pbg', 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc')
ON CONFLICT (id, "companyId") DO UPDATE
SET "materialFormId" = EXCLUDED."materialFormId",
    "materialSubstanceId" = EXCLUDED."materialSubstanceId",
    "gradeId" = EXCLUDED."gradeId",
    "dimensionId" = EXCLUDED."dimensionId",
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now();

-- 4. One raw-material line per part with the drawing's per-unit usage.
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
    ('19300100010001', 'SUS304-PLATE-3.0', 2.55::numeric, '19300100010001.pdf'),
    ('19300100020001', 'SUS304-PLATE-3.0', 2.42::numeric, '19300100020001.pdf'),
    ('19300100030001', 'SUS304-PLATE-2.0', 1.23::numeric, '19300100030001.pdf'),
    ('19300100040001', 'SUS304-PLATE-2.0', 0.89::numeric, '19300100040001.pdf'),
    ('19300100080001', 'SUS304-PLATE-3.0', 4.77::numeric, '19300100080001.pdf'),
    ('19300100090001', 'SUS304-PLATE-3.0', 0.20::numeric, '19300100090001.pdf'),
    ('19300100100001', 'SUS304-PLATE-3.0', 2.61::numeric, '19300100100001.pdf'),
    ('19300100110001', 'SUS304-ROD-12', 0.19::numeric, '19300100110001.pdf')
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
  FROM (VALUES ('SUS304-PLATE-2.0'), ('SUS304-ROD-12')) AS expected(readable_id)
  WHERE NOT EXISTS (
    SELECT 1 FROM item
    WHERE item."readableId" = expected.readable_id
      AND item."companyId" = 'd8s9bh4f8gm357312pbg'
      AND item.type = 'Material'
  );

  SELECT count(*) INTO v_missing_attributes
  FROM (VALUES ('SUS304-PLATE-2.0'), ('SUS304-ROD-12')) AS expected(readable_id)
  WHERE NOT EXISTS (
    SELECT 1 FROM "material"
    WHERE "material".id = expected.readable_id
      AND "material"."materialSubstanceId" = 'stainless'
      AND "material"."gradeId" = 'stainless-304'
      AND "material"."dimensionId" IS NOT NULL
  );

  SELECT count(*) INTO v_missing_bom
  FROM (VALUES
      ('19300100010001', 'SUS304-PLATE-3.0', 2.55::numeric),
      ('19300100020001', 'SUS304-PLATE-3.0', 2.42::numeric),
      ('19300100030001', 'SUS304-PLATE-2.0', 1.23::numeric),
      ('19300100040001', 'SUS304-PLATE-2.0', 0.89::numeric),
      ('19300100080001', 'SUS304-PLATE-3.0', 4.77::numeric),
      ('19300100090001', 'SUS304-PLATE-3.0', 0.20::numeric),
      ('19300100100001', 'SUS304-PLATE-3.0', 2.61::numeric),
      ('19300100110001', 'SUS304-ROD-12', 0.19::numeric)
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
