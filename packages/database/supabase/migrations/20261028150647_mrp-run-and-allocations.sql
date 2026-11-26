CREATE TYPE "mrpAllocationSourceType" AS ENUM ('Inventory', 'Purchase Order', 'Production Order');
CREATE TYPE "mrpAllocationStatus" AS ENUM ('Open', 'Partially Consumed', 'Consumed', 'Released');

CREATE TABLE "mrpRun" (
    "id" TEXT NOT NULL DEFAULT id('mrprun'),
    "companyId" TEXT NOT NULL,
    "rootJobId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Completed',
    "parameters" JSONB,

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id"),
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    FOREIGN KEY ("rootJobId") REFERENCES "job"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpRun_companyId_idx" ON "mrpRun" ("companyId");
CREATE INDEX "mrpRun_rootJobId_idx" ON "mrpRun" ("rootJobId");

CREATE TABLE "mrpAllocation" (
    "id" TEXT NOT NULL DEFAULT id('mrpalloc'),
    "mrpRunId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "jobMaterialId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "locationId" TEXT,
    "requiredQuantity" NUMERIC NOT NULL,
    "allocatedQuantity" NUMERIC NOT NULL,
    "consumedQuantity" NUMERIC NOT NULL DEFAULT 0,
    "sourceType" "mrpAllocationSourceType" NOT NULL,
    "sourceId" TEXT,
    "status" "mrpAllocationStatus" NOT NULL DEFAULT 'Open',

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id"),
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    FOREIGN KEY ("mrpRunId", "companyId") REFERENCES "mrpRun"("id", "companyId") ON DELETE CASCADE,
    FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE,
    FOREIGN KEY ("jobMaterialId") REFERENCES "jobMaterial"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpAllocation_companyId_idx" ON "mrpAllocation" ("companyId");
CREATE INDEX "mrpAllocation_mrpRunId_idx" ON "mrpAllocation" ("mrpRunId");
CREATE INDEX "mrpAllocation_jobMaterialId_idx" ON "mrpAllocation" ("jobMaterialId");
CREATE INDEX "mrpAllocation_itemId_locationId_status_idx" ON "mrpAllocation" ("itemId", "locationId", "status");
CREATE INDEX "mrpAllocation_sourceId_idx" ON "mrpAllocation" ("sourceId");

ALTER TABLE "public"."mrpRun" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."mrpRun"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."mrpRun"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."mrpRun"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."mrpRun"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_delete'))::text[]
  )
);

ALTER TABLE "public"."mrpAllocation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."mrpAllocation"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."mrpAllocation"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."mrpAllocation"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."mrpAllocation"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_delete'))::text[]
  )
);
