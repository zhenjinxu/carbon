import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildMrpTraceMaterials } from "./mrp-trace-materials.server";

export type TraceNodeType =
  | "SalesOrderLine"
  | "Job"
  | "JobMaterial"
  | "Allocation"
  | "PurchaseOrderLine"
  | "PurchaseRequirement"
  | "Inventory"
  | "StockTransfer";

export type TraceRelation =
  | "Demand"
  | "ChildJob"
  | "Allocation"
  | "Supply"
  | "Transfer";

export type TraceNodeInput = {
  parentNodeId?: string | null;
  nodeType: TraceNodeType;
  level: number;
  refId?: string | null;
  refReadableId?: string | null;
  itemId?: string | null;
  itemReadableId?: string | null;
  quantity: number;
  unitOfMeasureCode?: string | null;
  status?: string | null;
  metadata?: Record<string, unknown> | null;
  sortOrder?: number;
};

export type TraceEdgeInput = {
  fromNodeId: string;
  toNodeId: string;
  relation: TraceRelation;
  quantity: number;
  unitOfMeasureCode?: string | null;
};

export type TraceNode = TraceNodeInput & { id: string };
export type TraceEdge = TraceEdgeInput & { id: string };

/**
 * Builds the MRP trace snapshot of one run: an immutable tree of
 * "demand -> document -> allocation -> supply" nodes plus the edges between
 * them, and a set of consistency checks. The snapshot never touches the
 * business tables; it only reads them.
 */
export async function withMrpTrace(
  db: SupabaseClient<any>,
  params: {
    companyId: string;
    userId: string;
    mrpRunId: string | null;
    rootJobId: string;
    salesOrderId?: string | null;
  }
) {
  const nodes: TraceNode[] = [];
  const edges: TraceEdge[] = [];
  let runId: string | null = null;

  const builder = {
    addNode(input: TraceNodeInput) {
      const id = randomUUID();
      nodes.push({ ...input, id });
      return id;
    },
    addEdge(input: TraceEdgeInput) {
      const id = randomUUID();
      edges.push({ ...input, id });
      return id;
    },
    findNode(predicate: (node: TraceNode) => boolean) {
      return nodes.find(predicate) ?? null;
    },
    nodes,
    edges,
    async persist() {
      if (!params.mrpRunId) return null;

      const run = await db
        .from("mrpTraceRun")
        .insert({
          companyId: params.companyId,
          mrpRunId: params.mrpRunId,
          rootJobId: params.rootJobId,
          salesOrderId: params.salesOrderId ?? null,
          status: "Completed",
          nodeCount: nodes.length,
          createdBy: params.userId
        })
        .select("id")
        .single();

      if (run.error || !run.data) return null;
      runId = run.data.id as string;

      const chunk = <T>(items: T[], size: number) => {
        const out: T[][] = [];
        for (let index = 0; index < items.length; index += size) {
          out.push(items.slice(index, index + size));
        }
        return out;
      };

      for (const batch of chunk(nodes, 500)) {
        const inserted = await db.from("mrpTraceNode").insert(
          batch.map((node, index) => ({
            id: node.id,
            runId,
            companyId: params.companyId,
            parentNodeId: node.parentNodeId ?? null,
            nodeType: node.nodeType,
            level: node.level,
            refId: node.refId ?? null,
            refReadableId: node.refReadableId ?? null,
            itemId: node.itemId ?? null,
            itemReadableId: node.itemReadableId ?? null,
            quantity: node.quantity,
            unitOfMeasureCode: node.unitOfMeasureCode ?? null,
            status: node.status ?? null,
            metadata: node.metadata ?? null,
            sortOrder: node.sortOrder ?? index,
            createdBy: params.userId
          }))
        );
        if (inserted.error) return null;
      }

      for (const batch of chunk(edges, 500)) {
        const inserted = await db.from("mrpTraceEdge").insert(
          batch.map((edge) => ({
            id: edge.id,
            runId,
            companyId: params.companyId,
            fromNodeId: edge.fromNodeId,
            toNodeId: edge.toNodeId,
            relation: edge.relation,
            quantity: edge.quantity,
            unitOfMeasureCode: edge.unitOfMeasureCode ?? null,
            createdBy: params.userId
          }))
        );
        if (inserted.error) return null;
      }

      // Material correspondence summary: one row per item with the demand and
      // the exact documents that cover it (kept immutable with the snapshot).
      const materialRows = await buildMrpTraceMaterials(db, {
        companyId: params.companyId,
        nodes,
        edges
      });
      for (const batch of chunk(materialRows, 200)) {
        const inserted = await db.from("mrpTraceMaterial").insert(
          batch.map((row) => ({
            runId,
            companyId: params.companyId,
            itemId: row.itemId,
            itemReadableId: row.itemReadableId,
            itemName: row.itemName,
            itemType: row.itemType,
            unitOfMeasureCode: row.unitOfMeasureCode,
            category: row.category,
            demandQuantity: row.demandQuantity,
            producedQuantity: row.producedQuantity,
            purchasedQuantity: row.purchasedQuantity,
            inventoryQuantity: row.inventoryQuantity,
            otherQuantity: row.otherQuantity,
            detail: row.detail,
            delta: row.delta,
            status: row.status,
            createdBy: params.userId
          }))
        );
        if (inserted.error) {
          // The trace itself must survive even if the optional material summary
          // cannot be written; the detail page falls back to computing it.
          console.error(
            "Failed to persist MRP trace materials",
            inserted.error
          );
          break;
        }
      }

      return runId;
    }
  };

  return builder;
}

type CheckInput = {
  ruleCode: string;
  severity: "Pass" | "Warning" | "Error";
  nodeId?: string | null;
  expected?: number | null;
  actual?: number | null;
  message: string;
};

export async function validateAndPersistMrpTrace(
  db: SupabaseClient<any>,
  params: {
    companyId: string;
    userId: string;
    runId: string;
    mrpRunId: string;
    rootJobId: string;
    nodes: TraceNode[];
    edges: TraceEdge[];
  }
) {
  const checks: CheckInput[] = [];

  const outgoing = new Map<string, TraceEdge[]>();
  for (const edge of params.edges) {
    const list = outgoing.get(edge.fromNodeId) ?? [];
    list.push(edge);
    outgoing.set(edge.fromNodeId, list);
  }

  // 1. Demand balance: every requirement line is covered by its outgoing edges.
  for (const node of params.nodes) {
    if (node.nodeType !== "JobMaterial") continue;
    const covered = (outgoing.get(node.id) ?? []).reduce(
      (sum, edge) => sum + Number(edge.quantity ?? 0),
      0
    );
    const delta = covered - node.quantity;
    checks.push({
      ruleCode: "DEMAND_BALANCE",
      severity: Math.abs(delta) <= 0.000001 ? "Pass" : "Warning",
      nodeId: node.id,
      expected: node.quantity,
      actual: covered,
      message:
        Math.abs(delta) <= 0.000001
          ? `${node.itemReadableId}: ${covered} covered`
          : `${node.itemReadableId}: covered ${covered} vs required ${node.quantity} (delta ${delta})`
    });
  }

  // 2. Make children must be produced (child job) or taken from stock / supply.
  for (const node of params.nodes) {
    if (node.nodeType !== "JobMaterial") continue;
    if (!node.metadata?.isMake) continue;
    const hasChildJob = (outgoing.get(node.id) ?? []).some(
      (edge) => edge.relation === "ChildJob"
    );
    checks.push({
      ruleCode: "MAKE_CHILD_JOB",
      severity: hasChildJob ? "Pass" : "Warning",
      nodeId: node.id,
      message: hasChildJob
        ? `${node.itemReadableId}: child job created`
        : `${node.itemReadableId}: no child job (covered by stock/supply)`
    });
  }

  // 3. Trace completeness: every allocation of the run has an allocation node.
  const { data: allocations } = await db
    .from("mrpAllocation")
    .select("id, jobMaterialId, itemId, allocatedQuantity")
    .eq("mrpRunId", params.mrpRunId)
    .eq("companyId", params.companyId);

  const allocationNodes = params.nodes.filter(
    (node) => node.nodeType === "Allocation"
  );
  checks.push({
    ruleCode: "ALLOCATION_TRACE_COMPLETE",
    severity:
      (allocations ?? []).length === allocationNodes.length
        ? "Pass"
        : "Warning",
    expected: (allocations ?? []).length,
    actual: allocationNodes.length,
    message: `${allocationNodes.length} allocation nodes for ${(allocations ?? []).length} allocations`
  });

  // 4. Purchase order merge: one line per item per purchase order.
  const { data: purchaseLines } = await db
    .from("purchaseOrderLine")
    .select("purchaseOrderId, itemId")
    .eq("companyId", params.companyId);

  const duplicateKeys = new Set<string>();
  const seen = new Set<string>();
  for (const line of purchaseLines ?? []) {
    const key = `${line.purchaseOrderId}:${line.itemId}`;
    if (seen.has(key)) duplicateKeys.add(key);
    seen.add(key);
  }
  checks.push({
    ruleCode: "PURCHASE_LINE_MERGED",
    severity: duplicateKeys.size === 0 ? "Pass" : "Warning",
    expected: 0,
    actual: duplicateKeys.size,
    message:
      duplicateKeys.size === 0
        ? "one line per item per purchase order"
        : `${duplicateKeys.size} duplicated item(s) on the same purchase order`
  });

  // 5. One level per job: every job in the exploded tree owns a single root
  // make method (no nested assembly copied back in).
  const { data: jobRows } = await db
    .from("job")
    .select("id, jobId, customFields")
    .eq("companyId", params.companyId);

  const treeJobIds = new Set<string>([params.rootJobId]);
  for (const job of jobRows ?? []) {
    if (job.customFields?.explodedFrom?.parentJobId) {
      const parent = job.customFields.explodedFrom.parentJobId as string;
      if (treeJobIds.has(parent)) treeJobIds.add(job.id);
    }
  }
  const { data: makeMethods } = await db
    .from("jobMakeMethod")
    .select("jobId, parentMaterialId")
    .eq("companyId", params.companyId)
    .in("jobId", [...treeJobIds])
    .is("parentMaterialId", null);

  const nestedAssemblies = (makeMethods ?? []).length - treeJobIds.size;
  checks.push({
    ruleCode: "ONE_LEVEL_PER_JOB",
    severity: nestedAssemblies <= 0 ? "Pass" : "Error",
    expected: 0,
    actual: Math.max(nestedAssemblies, 0),
    message:
      nestedAssemblies <= 0
        ? `${treeJobIds.size} jobs, one root make method each`
        : `${nestedAssemblies} extra root make method(s) found`
  });

  const passCount = checks.filter((check) => check.severity === "Pass").length;
  const warningCount = checks.filter(
    (check) => check.severity === "Warning"
  ).length;
  const errorCount = checks.filter(
    (check) => check.severity === "Error"
  ).length;

  if (checks.length > 0) {
    await db.from("mrpTraceCheck").insert(
      checks.map((check) => ({
        id: randomUUID(),
        runId: params.runId,
        companyId: params.companyId,
        ruleCode: check.ruleCode,
        severity: check.severity,
        nodeId: check.nodeId ?? null,
        expected: check.expected ?? null,
        actual: check.actual ?? null,
        delta:
          check.expected != null && check.actual != null
            ? Number(check.actual) - Number(check.expected)
            : null,
        message: check.message,
        createdBy: params.userId
      }))
    );
  }

  await db
    .from("mrpTraceRun")
    .update({
      passCount,
      warningCount,
      errorCount,
      nodeCount: params.nodes.length,
      updatedBy: params.userId,
      updatedAt: new Date().toISOString()
    })
    .eq("id", params.runId);

  return { passCount, warningCount, errorCount };
}
