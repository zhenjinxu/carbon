CREATE TYPE "mrpTraceNodeType" AS ENUM ('SalesOrderLine', 'Job', 'JobMaterial', 'Allocation', 'PurchaseOrderLine', 'Inventory', 'StockTransfer');
CREATE TYPE "mrpTraceRelation" AS ENUM ('Demand', 'ChildJob', 'Allocation', 'Supply', 'Transfer');
CREATE TYPE "mrpTraceCheckSeverity" AS ENUM ('Pass', 'Warning', 'Error');

CREATE TABLE "mrpTraceRun" (
    "id" TEXT NOT NULL DEFAULT id('mrptrace'),
    "companyId" TEXT NOT NULL,
    "mrpRunId" TEXT,
    "rootJobId" TEXT,
    "salesOrderId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Completed',
    "nodeCount" INTEGER NOT NULL DEFAULT 0,
    "passCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id"),
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpTraceRun_companyId_idx" ON "mrpTraceRun" ("companyId");
CREATE INDEX "mrpTraceRun_mrpRunId_idx" ON "mrpTraceRun" ("mrpRunId");
CREATE INDEX "mrpTraceRun_rootJobId_idx" ON "mrpTraceRun" ("rootJobId");
CREATE INDEX "mrpTraceRun_createdAt_idx" ON "mrpTraceRun" ("createdAt");

CREATE TABLE "mrpTraceNode" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "parentNodeId" TEXT,
    "nodeType" "mrpTraceNodeType" NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "refId" TEXT,
    "refReadableId" TEXT,
    "itemId" TEXT,
    "itemReadableId" TEXT,
    "quantity" NUMERIC NOT NULL DEFAULT 0,
    "unitOfMeasureCode" TEXT,
    "status" TEXT,
    "metadata" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id"),
    FOREIGN KEY ("runId", "companyId") REFERENCES "mrpTraceRun"("id", "companyId") ON DELETE CASCADE,
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpTraceNode_runId_idx" ON "mrpTraceNode" ("runId");
CREATE INDEX "mrpTraceNode_parentNodeId_idx" ON "mrpTraceNode" ("parentNodeId");
CREATE INDEX "mrpTraceNode_itemId_idx" ON "mrpTraceNode" ("itemId");
CREATE INDEX "mrpTraceNode_nodeType_idx" ON "mrpTraceNode" ("nodeType");

CREATE TABLE "mrpTraceEdge" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fromNodeId" TEXT NOT NULL,
    "toNodeId" TEXT NOT NULL,
    "relation" "mrpTraceRelation" NOT NULL,
    "quantity" NUMERIC NOT NULL DEFAULT 0,
    "unitOfMeasureCode" TEXT,

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id"),
    FOREIGN KEY ("runId", "companyId") REFERENCES "mrpTraceRun"("id", "companyId") ON DELETE CASCADE,
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpTraceEdge_runId_idx" ON "mrpTraceEdge" ("runId");
CREATE INDEX "mrpTraceEdge_fromNodeId_idx" ON "mrpTraceEdge" ("fromNodeId");
CREATE INDEX "mrpTraceEdge_toNodeId_idx" ON "mrpTraceEdge" ("toNodeId");

CREATE TABLE "mrpTraceCheck" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ruleCode" TEXT NOT NULL,
    "severity" "mrpTraceCheckSeverity" NOT NULL,
    "nodeId" TEXT,
    "expected" NUMERIC,
    "actual" NUMERIC,
    "delta" NUMERIC,
    "message" TEXT,

    "createdBy" TEXT NOT NULL REFERENCES "user"("id"),
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id"),
    FOREIGN KEY ("runId", "companyId") REFERENCES "mrpTraceRun"("id", "companyId") ON DELETE CASCADE,
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX "mrpTraceCheck_runId_idx" ON "mrpTraceCheck" ("runId");
CREATE INDEX "mrpTraceCheck_severity_idx" ON "mrpTraceCheck" ("severity");

ALTER TABLE "public"."mrpTraceRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."mrpTraceNode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."mrpTraceEdge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."mrpTraceCheck" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SELECT" ON "public"."mrpTraceRun"
FOR SELECT USING ("companyId" = ANY ((SELECT get_companies_with_employee_role())::text[]));

CREATE POLICY "SELECT" ON "public"."mrpTraceNode"
FOR SELECT USING ("companyId" = ANY ((SELECT get_companies_with_employee_role())::text[]));

CREATE POLICY "SELECT" ON "public"."mrpTraceEdge"
FOR SELECT USING ("companyId" = ANY ((SELECT get_companies_with_employee_role())::text[]));

CREATE POLICY "SELECT" ON "public"."mrpTraceCheck"
FOR SELECT USING ("companyId" = ANY ((SELECT get_companies_with_employee_role())::text[]));

-- Retention: traces older than p_days are deleted (nodes/edges/checks cascade).
CREATE OR REPLACE FUNCTION cleanup_mrp_trace(p_days INTEGER DEFAULT 90)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM "mrpTraceRun"
   WHERE "createdAt" < NOW() - (p_days || ' days')::interval;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

GRANT EXECUTE ON FUNCTION cleanup_mrp_trace(INTEGER) TO authenticated, service_role;
