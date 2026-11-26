CREATE TABLE "mrpTraceMaterial" (
    "id" TEXT NOT NULL DEFAULT id('mrptracemat'),
    "runId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "itemId" TEXT,
    "itemReadableId" TEXT,
    "itemName" TEXT,
    "itemType" TEXT,
    "unitOfMeasureCode" TEXT,
    "category" TEXT NOT NULL DEFAULT 'Make',
    "demandQuantity" NUMERIC NOT NULL DEFAULT 0,
    "producedQuantity" NUMERIC NOT NULL DEFAULT 0,
    "purchasedQuantity" NUMERIC NOT NULL DEFAULT 0,
    "inventoryQuantity" NUMERIC NOT NULL DEFAULT 0,
    "otherQuantity" NUMERIC NOT NULL DEFAULT 0,
    "detail" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "delta" NUMERIC NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Balanced',

    "createdBy" TEXT,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("runId", "companyId") REFERENCES "mrpTraceRun"("id", "companyId") ON DELETE CASCADE,
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpTraceMaterial_runId_idx" ON "mrpTraceMaterial" ("runId");
CREATE INDEX "mrpTraceMaterial_companyId_idx" ON "mrpTraceMaterial" ("companyId");
CREATE INDEX "mrpTraceMaterial_itemId_idx" ON "mrpTraceMaterial" ("itemId");

ALTER TABLE "public"."mrpTraceMaterial" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."mrpTraceMaterial"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."mrpTraceMaterial"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."mrpTraceMaterial"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."mrpTraceMaterial"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_delete'))::text[]
  )
);
