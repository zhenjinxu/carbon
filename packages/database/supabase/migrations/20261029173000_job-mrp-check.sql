ALTER TABLE "job"
  ADD COLUMN IF NOT EXISTS "mrpCheckStatus" TEXT NOT NULL DEFAULT 'NotChecked',
  ADD COLUMN IF NOT EXISTS "mrpCheckMessage" TEXT,
  ADD COLUMN IF NOT EXISTS "mrpCheckedAt" TIMESTAMP WITH TIME ZONE;

CREATE TABLE "jobMrpCheck" (
    "id" TEXT NOT NULL DEFAULT id('jobmrpcheck'),
    "jobId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "issues" JSONB NOT NULL DEFAULT '[]'::jsonb,

    "checkedBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE,
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "jobMrpCheck_jobId_idx" ON "jobMrpCheck" ("jobId");
CREATE INDEX "jobMrpCheck_companyId_idx" ON "jobMrpCheck" ("companyId");
CREATE INDEX "jobMrpCheck_createdAt_idx" ON "jobMrpCheck" ("createdAt");

ALTER TABLE "public"."jobMrpCheck" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."jobMrpCheck"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."jobMrpCheck"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."jobMrpCheck"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."jobMrpCheck"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('production_delete'))::text[]
  )
);
