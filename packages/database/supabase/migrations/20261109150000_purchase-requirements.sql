DO $$
BEGIN
  CREATE TYPE "purchaseRequirementSourceType" AS ENUM (
    'MRP',
    'Job',
    'Sales Order',
    'Reorder',
    'Manual'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "purchaseRequirementStatus" AS ENUM (
    'Open',
    'Partially Ordered',
    'Ordered',
    'Closed',
    'Cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "purchaseRequirementAllocationStatus" AS ENUM (
    'Active',
    'Released'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE "mrpTraceNodeType" ADD VALUE IF NOT EXISTS 'PurchaseRequirement';

CREATE SEQUENCE IF NOT EXISTS "purchase_requirement_seq" START 1;

CREATE TABLE IF NOT EXISTS "purchaseRequirement" (
  "id" TEXT NOT NULL DEFAULT id('pr'),
  "companyId" TEXT NOT NULL,
  "requirementId" TEXT NOT NULL DEFAULT (
    'PR' || lpad(nextval('purchase_requirement_seq')::text, 6, '0')
  ),
  "requirementKey" TEXT NOT NULL,
  "sourceType" "purchaseRequirementSourceType" NOT NULL DEFAULT 'MRP',
  "sourceDocumentId" TEXT,
  "sourceLineId" TEXT,
  "mrpRunId" TEXT,
  "jobId" TEXT,
  "jobMaterialId" TEXT,
  "itemId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "requiredDate" DATE,
  "quantity" NUMERIC NOT NULL CHECK ("quantity" > 0),
  "unitOfMeasureCode" TEXT,
  "conversionFactor" NUMERIC NOT NULL DEFAULT 1,
  "status" "purchaseRequirementStatus" NOT NULL DEFAULT 'Open',
  "suggestedSupplierId" TEXT,
  "buyerId" TEXT,
  "notes" TEXT,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id"),
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  CONSTRAINT "purchaseRequirement_requirementId_companyId_key"
    UNIQUE ("requirementId", "companyId"),
  CONSTRAINT "purchaseRequirement_requirementKey_companyId_key"
    UNIQUE ("requirementKey", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("locationId") REFERENCES "location"("id") ON DELETE RESTRICT,
  FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE SET NULL,
  FOREIGN KEY ("suggestedSupplierId") REFERENCES "supplier"("id") ON DELETE SET NULL,
  FOREIGN KEY ("buyerId") REFERENCES "user"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "purchaseRequirement_companyId_idx"
  ON "purchaseRequirement" ("companyId");
CREATE INDEX IF NOT EXISTS "purchaseRequirement_companyId_status_idx"
  ON "purchaseRequirement" ("companyId", "status");
CREATE INDEX IF NOT EXISTS "purchaseRequirement_companyId_itemId_idx"
  ON "purchaseRequirement" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "purchaseRequirement_companyId_locationId_idx"
  ON "purchaseRequirement" ("companyId", "locationId");

CREATE TABLE IF NOT EXISTS "purchaseRequirementAllocation" (
  "id" TEXT NOT NULL DEFAULT id('pra'),
  "companyId" TEXT NOT NULL,
  "requirementId" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "purchaseOrderLineId" TEXT NOT NULL,
  "supplierId" TEXT,
  "quantity" NUMERIC NOT NULL CHECK ("quantity" > 0),
  "status" "purchaseRequirementAllocationStatus" NOT NULL DEFAULT 'Active',
  "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id"),
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  CONSTRAINT "purchaseRequirementAllocation_requirementId_purchaseOrderLineId_key"
    UNIQUE ("requirementId", "purchaseOrderLineId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requirementId", "companyId")
    REFERENCES "purchaseRequirement"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("purchaseOrderId") REFERENCES "purchaseOrder"("id") ON DELETE CASCADE,
  FOREIGN KEY ("purchaseOrderLineId") REFERENCES "purchaseOrderLine"("id") ON DELETE CASCADE,
  FOREIGN KEY ("supplierId") REFERENCES "supplier"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "purchaseRequirementAllocation_companyId_idx"
  ON "purchaseRequirementAllocation" ("companyId");
CREATE INDEX IF NOT EXISTS "purchaseRequirementAllocation_requirementId_idx"
  ON "purchaseRequirementAllocation" ("requirementId");
CREATE INDEX IF NOT EXISTS "purchaseRequirementAllocation_purchaseOrderId_idx"
  ON "purchaseRequirementAllocation" ("purchaseOrderId");

ALTER TABLE "public"."purchaseRequirement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."purchaseRequirementAllocation" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "SELECT" ON "public"."purchaseRequirement";
DROP POLICY IF EXISTS "INSERT" ON "public"."purchaseRequirement";
DROP POLICY IF EXISTS "UPDATE" ON "public"."purchaseRequirement";
DROP POLICY IF EXISTS "DELETE" ON "public"."purchaseRequirement";
DROP POLICY IF EXISTS "SELECT" ON "public"."purchaseRequirementAllocation";
DROP POLICY IF EXISTS "INSERT" ON "public"."purchaseRequirementAllocation";
DROP POLICY IF EXISTS "UPDATE" ON "public"."purchaseRequirementAllocation";
DROP POLICY IF EXISTS "DELETE" ON "public"."purchaseRequirementAllocation";

CREATE POLICY "SELECT" ON "public"."purchaseRequirement"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);
CREATE POLICY "INSERT" ON "public"."purchaseRequirement"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_create'))::text[]
  )
);
CREATE POLICY "UPDATE" ON "public"."purchaseRequirement"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_update'))::text[]
  )
);
CREATE POLICY "DELETE" ON "public"."purchaseRequirement"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_delete'))::text[]
  )
);

CREATE POLICY "SELECT" ON "public"."purchaseRequirementAllocation"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);
CREATE POLICY "INSERT" ON "public"."purchaseRequirementAllocation"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_create'))::text[]
  )
);
CREATE POLICY "UPDATE" ON "public"."purchaseRequirementAllocation"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_update'))::text[]
  )
);
CREATE POLICY "DELETE" ON "public"."purchaseRequirementAllocation"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('purchasing_delete'))::text[]
  )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."purchaseRequirement" TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."purchaseRequirementAllocation" TO authenticated;

-- Keep the requirement status derived from active allocations. The only
-- statuses that are manually controlled are Closed and Cancelled.
CREATE OR REPLACE FUNCTION public.sync_purchase_requirement_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requirement_id TEXT;
  v_company_id TEXT;
  v_required NUMERIC;
  v_allocated NUMERIC;
BEGIN
  v_requirement_id := COALESCE(NEW."requirementId", OLD."requirementId");
  v_company_id := COALESCE(NEW."companyId", OLD."companyId");

  SELECT "quantity" INTO v_required
  FROM "purchaseRequirement"
  WHERE "id" = v_requirement_id AND "companyId" = v_company_id;

  IF v_required IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COALESCE(SUM("quantity"), 0) INTO v_allocated
  FROM "purchaseRequirementAllocation"
  WHERE "requirementId" = v_requirement_id
    AND "companyId" = v_company_id
    AND "status" = 'Active';

  UPDATE "purchaseRequirement"
  SET
    "status" = CASE
      WHEN v_allocated <= 0 THEN 'Open'::"purchaseRequirementStatus"
      WHEN v_allocated < v_required THEN 'Partially Ordered'::"purchaseRequirementStatus"
      ELSE 'Ordered'::"purchaseRequirementStatus"
    END,
    "updatedAt" = NOW()
  WHERE "id" = v_requirement_id
    AND "companyId" = v_company_id
    AND "status" NOT IN ('Closed', 'Cancelled');

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS sync_purchase_requirement_status ON "purchaseRequirementAllocation";
CREATE TRIGGER sync_purchase_requirement_status
AFTER INSERT OR UPDATE OR DELETE ON "purchaseRequirementAllocation"
FOR EACH ROW
EXECUTE FUNCTION public.sync_purchase_requirement_status();

-- Rejecting a PO releases any active requirement claims so buyers can re-source it.
CREATE OR REPLACE FUNCTION public.release_purchase_requirement_allocations_on_reject()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW."status" = 'Rejected' AND OLD."status" IS DISTINCT FROM NEW."status" THEN
    UPDATE "purchaseRequirementAllocation"
       SET "status" = 'Released', "updatedAt" = NOW()
     WHERE "purchaseOrderId" = NEW."id"
       AND "companyId" = NEW."companyId"
       AND "status" = 'Active';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS release_purchase_requirement_allocations_on_reject ON "purchaseOrder";
CREATE TRIGGER release_purchase_requirement_allocations_on_reject
AFTER UPDATE OF "status" ON "purchaseOrder"
FOR EACH ROW
EXECUTE FUNCTION public.release_purchase_requirement_allocations_on_reject();

-- Atomic buyer action: claim selected quantities and create the PO in one
-- transaction. A requirement can be split across suppliers by calling this
-- function again with the remaining quantity.
CREATE OR REPLACE FUNCTION public.create_purchase_order_from_requirements(
  p_company_id TEXT,
  p_user_id TEXT,
  p_supplier_id TEXT,
  p_location_id TEXT,
  p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids TEXT[];
  v_count INTEGER;
  v_requirement RECORD;
  v_line RECORD;
  v_item RECORD;
  v_supplier RECORD;
  v_supplier_part RECORD;
  v_allocated NUMERIC;
  v_po_id TEXT;
  v_po_readable TEXT;
  v_si_id TEXT;
  v_line_id TEXT;
  v_sort INTEGER := 0;
  v_purchase_uom TEXT;
  v_conversion NUMERIC;
  v_price NUMERIC;
BEGIN
  IF p_supplier_id IS NULL OR p_supplier_id = '' THEN
    RAISE EXCEPTION 'Supplier is required';
  END IF;
  IF p_lines IS NULL OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one requirement is required';
  END IF;

  SELECT array_agg(DISTINCT (value->>'requirementId')::TEXT)
    INTO v_ids
    FROM jsonb_array_elements(p_lines);

  SELECT COUNT(*) INTO v_count
  FROM "purchaseRequirement"
  WHERE "companyId" = p_company_id AND "id" = ANY(v_ids);

  IF v_count <> array_length(v_ids, 1) THEN
    RAISE EXCEPTION 'One or more purchase requirements were not found';
  END IF;

  PERFORM 1
  FROM "purchaseRequirement"
  WHERE "companyId" = p_company_id AND "id" = ANY(v_ids)
  FOR UPDATE;

  SELECT "name", "currencyCode"
    INTO v_supplier
    FROM "supplier"
   WHERE "id" = p_supplier_id AND "companyId" = p_company_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;

  SELECT get_next_sequence('purchaseOrder', p_company_id) INTO v_po_readable;

  INSERT INTO "supplierInteraction" ("companyId", "supplierId")
  VALUES (p_company_id, p_supplier_id)
  RETURNING "id" INTO v_si_id;

  INSERT INTO "purchaseOrder" (
    "purchaseOrderId", "status", "supplierId", "companyId", "createdBy",
    "supplierInteractionId", "currencyCode", "purchaseOrderType", "orderDate"
  )
  VALUES (
    v_po_readable, 'Draft', p_supplier_id, p_company_id, p_user_id,
    v_si_id, COALESCE(v_supplier."currencyCode", 'CNY'), 'Purchase', CURRENT_DATE
  )
  RETURNING "id" INTO v_po_id;

  INSERT INTO "purchaseOrderDelivery" ("id", "locationId", "companyId", "updatedBy")
  VALUES (v_po_id, p_location_id, p_company_id, p_user_id)
  ON CONFLICT ("id") DO NOTHING;

  INSERT INTO "purchaseOrderPayment" ("id", "companyId", "updatedBy")
  VALUES (v_po_id, p_company_id, p_user_id)
  ON CONFLICT ("id") DO NOTHING;

  FOR v_line IN
    SELECT *
    FROM jsonb_to_recordset(p_lines)
      AS x("requirementId" TEXT, "quantity" NUMERIC)
  LOOP
    IF v_line."quantity" IS NULL OR v_line."quantity" <= 0 THEN
      RAISE EXCEPTION 'Requirement quantity must be greater than zero';
    END IF;

    SELECT *
      INTO v_requirement
      FROM "purchaseRequirement"
     WHERE "id" = v_line."requirementId"
       AND "companyId" = p_company_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Purchase requirement % not found', v_line."requirementId";
    END IF;

    SELECT COALESCE(SUM("quantity"), 0)
      INTO v_allocated
      FROM "purchaseRequirementAllocation"
     WHERE "requirementId" = v_requirement."id"
       AND "companyId" = p_company_id
       AND "status" = 'Active';

    IF v_line."quantity" > (v_requirement."quantity" - v_allocated) THEN
      RAISE EXCEPTION 'Requirement % only has % remaining',
        v_requirement."requirementId",
        (v_requirement."quantity" - v_allocated);
    END IF;

    SELECT "name", "unitOfMeasureCode"
      INTO v_item
      FROM "item"
     WHERE "id" = v_requirement."itemId"
       AND "companyId" = p_company_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item for requirement % not found', v_requirement."requirementId";
    END IF;

    SELECT "id", "supplierUnitOfMeasureCode", "conversionFactor", "unitPrice"
      INTO v_supplier_part
      FROM "supplierPart"
     WHERE "itemId" = v_requirement."itemId"
       AND "supplierId" = p_supplier_id
       AND "companyId" = p_company_id
       AND "active" = TRUE
     LIMIT 1;

    v_purchase_uom := COALESCE(
      v_supplier_part."supplierUnitOfMeasureCode",
      v_item."unitOfMeasureCode"
    );
    v_conversion := COALESCE(v_supplier_part."conversionFactor", 1);
    v_price := COALESCE(v_supplier_part."unitPrice", 0);
    v_sort := v_sort + 1;

    INSERT INTO "purchaseOrderLine" (
      "purchaseOrderId", "purchaseOrderLineType", "itemId", "description",
      "purchaseQuantity",
      "supplierUnitPrice", "inventoryUnitOfMeasureCode",
      "purchaseUnitOfMeasureCode", "conversionFactor", "requiredDate",
      "locationId", "companyId", "createdBy", "sortOrder", "exchangeRate",
      "supplierShippingCost", "supplierTaxAmount", "supplierPartId"
    )
    VALUES (
      v_po_id, 'Part', v_requirement."itemId", v_item."name",
      v_line."quantity",
      v_price, v_item."unitOfMeasureCode", v_purchase_uom, v_conversion,
      v_requirement."requiredDate", p_location_id, p_company_id, p_user_id,
      v_sort, 1, 0, 0, v_supplier_part."id"
    )
    RETURNING "id" INTO v_line_id;

    INSERT INTO "purchaseRequirementAllocation" (
      "companyId", "requirementId", "purchaseOrderId", "purchaseOrderLineId",
      "supplierId", "quantity", "status", "createdBy"
    )
    VALUES (
      p_company_id, v_requirement."id", v_po_id, v_line_id,
      p_supplier_id, v_line."quantity", 'Active', p_user_id
    );
  END LOOP;

  RETURN jsonb_build_object(
    'purchaseOrderId', v_po_id,
    'purchaseOrderReadableId', v_po_readable
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_purchase_order_from_requirements(
  TEXT, TEXT, TEXT, TEXT, JSONB
) TO authenticated;
