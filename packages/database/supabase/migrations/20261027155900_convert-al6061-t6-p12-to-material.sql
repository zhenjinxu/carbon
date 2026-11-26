-- Convert the raw-material item AL6061-T6-P12 from Part to Material and give it
-- the plate attributes its drawing requires.
--
-- Part 1924725417 (固定板, 6061-T6 plate, 12 mm) is made from a purchased raw
-- material. It was first added as a Part item (the PLM API always creates
-- Parts), which puts it in the parts list and leaves it without material
-- attributes. A raw material must be a Material item so it carries form /
-- substance / grade / thickness and appears in the materials list.
--
-- The item id is kept, so the existing BOM row on
-- u8method_631370d98d3852caa35fbb3d and the job material row of J000029 keep
-- pointing at the same record.
--
-- 12 mm is not in the global materialDimension catalogue (it only has imperial
-- plate gauges), so add the metric option for this company first.

INSERT INTO "materialDimension" (id, "materialFormId", name, "isMetric", "companyId")
VALUES ('plate-12mm', 'plate', '12 mm', TRUE, 'd8s9bh4f8gm357312pbg')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    "isMetric" = EXCLUDED."isMetric";

UPDATE item
SET type = 'Material',
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now()
WHERE "readableId" = 'AL6061-T6-P12'
  AND "companyId" = 'd8s9bh4f8gm357312pbg'
  AND type = 'Part';

INSERT INTO "material" (
  id,
  "materialFormId",
  "materialSubstanceId",
  "gradeId",
  "dimensionId",
  "companyId",
  "createdBy"
)
VALUES (
  'AL6061-T6-P12',
  'plate',
  'aluminum',
  'aluminum-6061',
  'plate-12mm',
  'd8s9bh4f8gm357312pbg',
  'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc'
)
ON CONFLICT (id, "companyId") DO UPDATE
SET "materialFormId" = EXCLUDED."materialFormId",
    "materialSubstanceId" = EXCLUDED."materialSubstanceId",
    "gradeId" = EXCLUDED."gradeId",
    "dimensionId" = EXCLUDED."dimensionId",
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now();

-- Existing BOM and job lines cached the old item type.
UPDATE "methodMaterial"
SET "itemType" = 'Material',
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now()
WHERE "itemId" = 'item_CUHUZuyJwKHnfzEz1r9Qum';

UPDATE "jobMaterial"
SET "itemType" = 'Material',
    "updatedBy" = 'ec76ca4d-f4b5-4458-9924-bdbc8f7f6ebc',
    "updatedAt" = now()
WHERE "itemId" = 'item_CUHUZuyJwKHnfzEz1r9Qum';

-- A Material item must not keep its Part record.
DELETE FROM "part"
WHERE id = 'AL6061-T6-P12'
  AND EXISTS (
    SELECT 1
    FROM item
    WHERE item."readableId" = 'AL6061-T6-P12'
      AND item.type = 'Material'
  );

-- Fail the migration instead of leaving a half-converted item.
DO $$
DECLARE
  v_type TEXT;
  v_dimension TEXT;
  v_form TEXT;
  v_substance TEXT;
  v_grade TEXT;
  v_part_rows INTEGER;
BEGIN
  SELECT type INTO v_type FROM item WHERE "readableId" = 'AL6061-T6-P12';
  SELECT "dimensionId", "materialFormId", "materialSubstanceId", "gradeId"
    INTO v_dimension, v_form, v_substance, v_grade
  FROM "material" WHERE id = 'AL6061-T6-P12';
  SELECT count(*) INTO v_part_rows FROM "part" WHERE id = 'AL6061-T6-P12';

  IF v_type IS DISTINCT FROM 'Material' THEN
    RAISE EXCEPTION 'AL6061-T6-P12 item type is %, expected Material', v_type;
  END IF;
  IF v_form IS DISTINCT FROM 'plate'
     OR v_substance IS DISTINCT FROM 'aluminum'
     OR v_grade IS DISTINCT FROM 'aluminum-6061'
     OR v_dimension IS DISTINCT FROM 'plate-12mm' THEN
    RAISE EXCEPTION
      'AL6061-T6-P12 material attributes incomplete: form=%, substance=%, grade=%, dimension=%',
      v_form, v_substance, v_grade, v_dimension;
  END IF;
  IF v_part_rows <> 0 THEN
    RAISE EXCEPTION 'AL6061-T6-P12 still has a part record';
  END IF;
END;
$$;
