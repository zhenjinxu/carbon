-- Phase 1 accounting foundation for engineer-to-order projects.
-- Adds period close state, accounting cutover, ETO revenue-recognition
-- configuration/manual ledger, and the default accounts needed by that flow.

DO $$
BEGIN
  CREATE TYPE "revenueRecognitionMethod" AS ENUM (
    'Percentage of Completion',
    'Completed Contract'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "revenueRecognitionStatus" AS ENUM ('Draft', 'Posted');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE "journalEntrySourceType" ADD VALUE IF NOT EXISTS 'Opening Balance';
ALTER TYPE "journalEntrySourceType" ADD VALUE IF NOT EXISTS 'Revenue Recognition';
ALTER TYPE "journalEntrySourceType" ADD VALUE IF NOT EXISTS 'Period Close';
ALTER TYPE "journalLineDocumentType" ADD VALUE IF NOT EXISTS 'Opening Balance';
ALTER TYPE "journalLineDocumentType" ADD VALUE IF NOT EXISTS 'Revenue Recognition';

ALTER TABLE "accountingPeriod"
  ADD COLUMN IF NOT EXISTS "lockedAt" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "lockedBy" TEXT REFERENCES "user"("id");

CREATE INDEX IF NOT EXISTS "accountingPeriod_companyId_idx"
  ON "accountingPeriod" ("companyId");
CREATE INDEX IF NOT EXISTS "accountingPeriod_companyId_lockedAt_idx"
  ON "accountingPeriod" ("companyId", "lockedAt");
CREATE INDEX IF NOT EXISTS "accountingPeriod_companyId_closedAt_idx"
  ON "accountingPeriod" ("companyId", "closedAt");

ALTER TABLE "companySettings"
  ADD COLUMN IF NOT EXISTS "accountingCutoverDate" DATE;

ALTER TABLE "accountDefault"
  ADD COLUMN IF NOT EXISTS "customerPrepaymentAccountId" TEXT REFERENCES "account"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "contractAssetAccountId" TEXT REFERENCES "account"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "retentionReceivableAccountId" TEXT REFERENCES "account"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "scrapAccountId" TEXT REFERENCES "account"("id") ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS "jobRevenueProfile" (
  "id" TEXT NOT NULL DEFAULT id('jrp'),
  "companyId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "method" "revenueRecognitionMethod" NOT NULL,
  "lockedAt" TIMESTAMP WITH TIME ZONE,
  "lockedBy" TEXT REFERENCES "user"("id"),
  "changeReason" TEXT,
  "approvedBy" TEXT REFERENCES "user"("id"),
  "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id"),
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  CONSTRAINT "jobRevenueProfile_jobId_companyId_key" UNIQUE ("jobId", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "jobRevenueProfile_companyId_idx"
  ON "jobRevenueProfile" ("companyId");
CREATE INDEX IF NOT EXISTS "jobRevenueProfile_jobId_idx"
  ON "jobRevenueProfile" ("jobId");

ALTER TABLE "public"."jobRevenueProfile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."jobRevenueProfile"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."jobRevenueProfile"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."jobRevenueProfile"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."jobRevenueProfile"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_delete'))::text[]
  )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."jobRevenueProfile" TO authenticated;

CREATE TABLE IF NOT EXISTS "revenueRecognition" (
  "id" TEXT NOT NULL DEFAULT id('rr'),
  "companyId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "accountingPeriodId" TEXT NOT NULL,
  "recognitionDate" DATE NOT NULL,
  "method" "revenueRecognitionMethod" NOT NULL,
  "contractValue" NUMERIC NOT NULL DEFAULT 0,
  "estimatedTotalCost" NUMERIC NOT NULL DEFAULT 0,
  "cumulativeActualCost" NUMERIC NOT NULL DEFAULT 0,
  "percentComplete" NUMERIC NOT NULL DEFAULT 0,
  "revenueRecognizedToDate" NUMERIC NOT NULL DEFAULT 0,
  "revenueThisPeriod" NUMERIC NOT NULL DEFAULT 0,
  "billedToDate" NUMERIC NOT NULL DEFAULT 0,
  "contractAsset" NUMERIC NOT NULL DEFAULT 0,
  "contractLiability" NUMERIC NOT NULL DEFAULT 0,
  "status" "revenueRecognitionStatus" NOT NULL DEFAULT 'Draft',
  "journalId" TEXT REFERENCES "journal"("id") ON DELETE SET NULL,
  "notes" TEXT,
  "approvedBy" TEXT REFERENCES "user"("id"),
  "approvedAt" TIMESTAMP WITH TIME ZONE,
  "postedBy" TEXT REFERENCES "user"("id"),
  "postedAt" TIMESTAMP WITH TIME ZONE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id"),
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  CONSTRAINT "revenueRecognition_jobId_period_companyId_key"
    UNIQUE ("jobId", "accountingPeriodId", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE,
  FOREIGN KEY ("accountingPeriodId") REFERENCES "accountingPeriod"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "revenueRecognition_companyId_idx"
  ON "revenueRecognition" ("companyId");
CREATE INDEX IF NOT EXISTS "revenueRecognition_jobId_idx"
  ON "revenueRecognition" ("jobId");
CREATE INDEX IF NOT EXISTS "revenueRecognition_accountingPeriodId_idx"
  ON "revenueRecognition" ("accountingPeriodId");

ALTER TABLE "public"."revenueRecognition" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."revenueRecognition"
FOR SELECT USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_role())::text[]
  )
);

CREATE POLICY "INSERT" ON "public"."revenueRecognition"
FOR INSERT WITH CHECK (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_create'))::text[]
  )
);

CREATE POLICY "UPDATE" ON "public"."revenueRecognition"
FOR UPDATE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_update'))::text[]
  )
);

CREATE POLICY "DELETE" ON "public"."revenueRecognition"
FOR DELETE USING (
  "companyId" = ANY (
    (SELECT get_companies_with_employee_permission('accounting_delete'))::text[]
  )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."revenueRecognition" TO authenticated;

-- Journal-level guard. This is the final database boundary for period close,
-- locked periods and the accounting cutover. Locked periods still allow manual
-- accounting adjustments; closed periods reject every posting.
CREATE OR REPLACE FUNCTION public.validate_journal_posting()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locked_at TIMESTAMP WITH TIME ZONE;
  v_closed_at TIMESTAMP WITH TIME ZONE;
  v_cutover_date DATE;
BEGIN
  IF NEW.status <> 'Posted' THEN
    RETURN NEW;
  END IF;

  IF NEW."accountingPeriodId" IS NOT NULL THEN
    SELECT "lockedAt", "closedAt"
      INTO v_locked_at, v_closed_at
      FROM "accountingPeriod"
     WHERE "id" = NEW."accountingPeriodId"
       AND "companyId" = NEW."companyId";

    IF v_closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Accounting period is closed. Reopen it before posting.';
    END IF;

    IF v_locked_at IS NOT NULL AND NEW."sourceType" <> 'Manual' THEN
      RAISE EXCEPTION 'Accounting period is locked. Only manual accounting adjustments are allowed.';
    END IF;
  END IF;

  SELECT "accountingCutoverDate"
    INTO v_cutover_date
    FROM "companySettings"
   WHERE "id" = NEW."companyId";

  IF v_cutover_date IS NOT NULL AND NEW."postingDate" < v_cutover_date THEN
    RAISE EXCEPTION 'Posting date % is before the accounting cutover date %.', NEW."postingDate", v_cutover_date;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_journal_posting ON "journal";
CREATE TRIGGER validate_journal_posting
  BEFORE INSERT OR UPDATE OF "status", "postingDate", "accountingPeriodId" ON "journal"
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_journal_posting();
