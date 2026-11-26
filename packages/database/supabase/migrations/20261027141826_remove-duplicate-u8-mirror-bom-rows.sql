-- Remove legacy U8 BOM mirror rows that duplicate a normalized BOM row.
--
-- The U8 BOM import produced one normalized row per source edge (id prefix
-- "mmat_", customFields.u8Bom, carrying baseQtyN/baseQtyD and the
-- externalIntegrationMapping). Some earlier import passes also left a legacy
-- mirror row for the same edge (customFields.u8, no u8Bom). Both rows render in
-- the part's BOM, and when both carry a quantity MRP counts the material twice.
-- The current data has 176 such pairs (export:
-- .codex/work/dedupe/duplicate-bom-pairs.csv); the normalized row is the
-- authoritative one.
--
-- A legacy row is deleted only when all of the following hold:
--   * it carries customFields.u8 and not customFields.u8Bom,
--   * a normalized row exists for the same make method + item + opComponentId,
--   * no externalIntegrationMapping points at it,
--   * no other methodMaterial references it as materialMakeMethodId.
-- Rows without a normalized counterpart are left untouched. The statement is
-- idempotent: after the first run no pair remains.

DELETE FROM "methodMaterial" legacy
USING "methodMaterial" normalized
WHERE legacy.id <> normalized.id
  AND legacy."makeMethodId" = normalized."makeMethodId"
  AND legacy."itemId" = normalized."itemId"
  AND legacy."customFields" ? 'u8'
  AND NOT (legacy."customFields" ? 'u8Bom')
  AND normalized."customFields" ? 'u8Bom'
  AND legacy."customFields"->'u8'->>'opComponentId'
      = normalized."customFields"->'u8Bom'->>'opComponentId'
  AND NOT EXISTS (
    SELECT 1
    FROM "externalIntegrationMapping" mapping
    WHERE mapping."entityType" = 'methodMaterial'
      AND mapping."entityId" = legacy.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "methodMaterial" child
    WHERE child."materialMakeMethodId" = legacy.id
  );

-- Fail the migration instead of leaving duplicates in place.
DO $$
DECLARE
  v_remaining INTEGER;
BEGIN
  SELECT count(*) INTO v_remaining
  FROM "methodMaterial" legacy
  JOIN "methodMaterial" normalized
    ON normalized."makeMethodId" = legacy."makeMethodId"
   AND normalized."itemId" = legacy."itemId"
   AND normalized.id <> legacy.id
  WHERE legacy."customFields" ? 'u8'
    AND NOT (legacy."customFields" ? 'u8Bom')
    AND normalized."customFields" ? 'u8Bom'
    AND legacy."customFields"->'u8'->>'opComponentId'
        = normalized."customFields"->'u8Bom'->>'opComponentId';

  IF v_remaining > 0 THEN
    RAISE EXCEPTION
      'duplicate U8 BOM mirror rows still present: %', v_remaining;
  END IF;
END;
$$;
