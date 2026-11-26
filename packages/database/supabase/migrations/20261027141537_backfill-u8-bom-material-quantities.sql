-- Backfill the material usage (quantity) of U8-imported BOM rows.
--
-- The U8 BOM importer writes quantity = baseQtyN / baseQtyD
-- (scripts/lib/u8-bom-carbon.cjs). A later bulk update on 2026-07-30 06:47:45
-- zeroed 1,619 normalized rows (id prefix "mmat") even though their
-- customFields.u8Bom still holds baseQtyN > 0 and baseQtyD = 1. With quantity 0
-- MRP computes zero material demand for those parts, so the drawing's material
-- usage never reaches purchasing planning.
--
-- Restore the usage from the import metadata. The statement is idempotent: it
-- only touches rows whose quantity is still 0 and whose source quantities are
-- present and positive, and it never changes rows that already carry a usage.
-- Legacy duplicate rows with customFields.u8 (the pre-normalization mirror) are
-- intentionally left untouched so the same material is not ordered twice.

UPDATE "methodMaterial" AS mm
SET quantity = (
      (mm."customFields"->'u8Bom'->>'baseQtyN')::numeric
      / ((mm."customFields"->'u8Bom'->>'baseQtyD')::numeric)
    ),
    "updatedAt" = now()
WHERE mm."customFields" ? 'u8Bom'
  AND mm.quantity = 0
  AND mm."customFields"->'u8Bom'->>'baseQtyN' ~ '^[0-9]+(\.[0-9]+)?$'
  AND mm."customFields"->'u8Bom'->>'baseQtyD' ~ '^[0-9]+(\.[0-9]+)?$'
  AND (mm."customFields"->'u8Bom'->>'baseQtyD')::numeric > 0
  AND (mm."customFields"->'u8Bom'->>'baseQtyN')::numeric > 0;

-- Fail the migration instead of silently leaving the zero-quantity rows behind.
DO $$
DECLARE
  v_remaining INTEGER;
BEGIN
  SELECT count(*) INTO v_remaining
  FROM "methodMaterial" mm
  WHERE mm."customFields" ? 'u8Bom'
    AND mm.quantity = 0
    AND mm."customFields"->'u8Bom'->>'baseQtyN' ~ '^[0-9]+(\.[0-9]+)?$'
    AND mm."customFields"->'u8Bom'->>'baseQtyD' ~ '^[0-9]+(\.[0-9]+)?$'
    AND (mm."customFields"->'u8Bom'->>'baseQtyD')::numeric > 0
    AND (mm."customFields"->'u8Bom'->>'baseQtyN')::numeric > 0;

  IF v_remaining > 0 THEN
    RAISE EXCEPTION
      'U8 BOM material quantities still zero for % rows', v_remaining;
  END IF;
END;
$$;
