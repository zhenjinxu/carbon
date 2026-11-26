-- Mark countable units of measure so requirement quantities only round up for
-- them.
--
-- `get-method` and `recalculate` used to round every job-material requirement to
-- a whole unit, so 2.2 kg of 6061-T6 plate (2 pieces x 1.1 kg) became 3 kg and
-- the purchase order for it asked for 3 kg. Countable units still need whole
-- numbers, so record which units are countable on the unit itself; the
-- requirement code reads `customFields.discrete` and only rounds those.
--
-- Units without the flag fall back to the standard catalogue defaults in
-- supabase/functions/lib/units.ts (EA/CS/PK/... countable, kg/m/l continuous).

UPDATE "unitOfMeasure"
SET "customFields" = COALESCE("customFields", '{}'::jsonb)
                     || jsonb_build_object('discrete', TRUE),
    "updatedAt" = now()
WHERE name IN (
    '件', '个', '张', '根', '片', '双', '包', '瓶', '桶', '卷',
    '台', '套', '只', '对', '组', '箱', '条', '副', 'EA'
  )
  AND COALESCE("customFields"->>'discrete', '') IS DISTINCT FROM 'true';

UPDATE "unitOfMeasure"
SET "customFields" = COALESCE("customFields", '{}'::jsonb)
                     || jsonb_build_object('discrete', FALSE),
    "updatedAt" = now()
WHERE name IN ('KG', 'MR', 'MM')
  AND COALESCE("customFields"->>'discrete', '') IS DISTINCT FROM 'false';
