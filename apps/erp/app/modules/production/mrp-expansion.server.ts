import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { validateAndPersistMrpTrace, withMrpTrace } from "./mrp-trace.server";
import { insertJob, upsertJobMethod } from "./production.service";

/**
 * Recursive MRP explosion for a job.
 *
 * The production model for this company is "one work order per BOM level":
 *
 *   job for a parent item
 *     -> direct Make-to-Order children  : their own job (recursively)
 *     -> direct Buy children            : purchase requirements
 *
 * A job therefore only keeps its own direct materials. When a Make-to-Order
 * child is split off into its own job, the child's sub-assembly (its
 * jobMakeMethod, materials and operations that were copied into the parent job)
 * is detached from the parent so the same demand is not counted twice.
 *
 * Every run writes one `mrpRun` row and one `mrpAllocation` row per (demand,
 * supply) pair, so multiple runs can allocate the same stock / purchase orders /
 * production orders without over-allocating, and every allocation stays
 * traceable to the run that created it.
 */
const MAX_DEPTH = 12;

type JobRow = {
  id: string;
  jobId: string;
  itemId: string;
  quantity: number;
  startDate: string | null;
  dueDate: string | null;
  locationId: string;
  salesOrderId: string | null;
  salesOrderLineId: string | null;
};

type ItemRow = {
  id: string;
  readableId: string;
  name: string;
  type: string;
  replenishmentSystem: string;
  defaultMethodType: string;
  unitOfMeasureCode: string;
  notes?: unknown;
};

type SupplyAllocationRef = {
  jobId: string;
  jobMaterialId: string;
  itemId: string;
};

export type CreatedJob = {
  jobId: string;
  itemId: string;
  itemReadableId: string;
  quantity: number;
};

export type PurchaseDemand = {
  itemId: string;
  itemReadableId: string;
  description: string;
  quantity: number;
  unitOfMeasureCode: string;
};

export type ExpansionResult = {
  createdJobs: CreatedJob[];
  reusedJobs: number;
  detachedAssemblies: number;
  purchaseDemands: PurchaseDemand[];
  purchaseRequirements: string[];
  skipped: string[];
  maxDepth: number;
  mrpRunId: string | null;
  allocatedQuantity: number;
};

type ExpansionParams = {
  jobId: string;
  companyId: string;
  companyGroupId: string;
  userId: string;
  locationId: string;
};

/**
 * Kaimidi BOM rows carry a 属性 (assembly / self-made / outsourced / standard /
 * no-purchase). It is stored on item.notes by the BOM importer and is the
 * authority for whether MRP should create a production order, a purchase line,
 * or nothing at all.
 */
function kaimidiMrpAttribute(notes: unknown): string | null {
  if (!notes || typeof notes !== "object") return null;
  const bomImport = (notes as Record<string, unknown>).bomImport;
  if (!bomImport || typeof bomImport !== "object") return null;
  const record = bomImport as Record<string, unknown>;
  if (typeof record.mrpAttribute === "string" && record.mrpAttribute.trim()) {
    return record.mrpAttribute.trim();
  }
  if (typeof record.attribute === "string" && record.attribute.trim()) {
    return record.attribute.trim();
  }
  const attributes = record.attributes;
  if (attributes && typeof attributes === "object") {
    const attributeKey = "属性";
    const value = (attributes as Record<string, unknown>)[attributeKey];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

type SupplyPool = {
  inventory: number;
  purchaseOrders: Array<{
    id: string;
    remaining: number;
    dueDate: string | null;
  }>;
  productionOrders: Array<{
    id: string;
    remaining: number;
    dueDate: string | null;
  }>;
};

export async function expandJobRequirements(
  client: SupabaseClient<Database>,
  params: ExpansionParams
): Promise<ExpansionResult> {
  const result: ExpansionResult = {
    createdJobs: [],
    reusedJobs: 0,
    detachedAssemblies: 0,
    purchaseDemands: [],
    purchaseRequirements: [],
    skipped: [],
    maxDepth: 0,
    mrpRunId: null,
    allocatedQuantity: 0
  };

  const demandByItem = new Map<string, PurchaseDemand>();
  const visitedJobIds = new Set<string>();

  // MRP run/allocation rows are system bookkeeping: write them with the
  // service role client so they are recorded regardless of the caller's row
  // level policies. The generated Database types do not include them yet, so
  // the calls stay untyped until the migration ships with new types.
  const serviceRole = await getCarbonServiceRole();
  const db = serviceRole as unknown as SupabaseClient<any>;

  // One record per MRP run so every allocation can be traced back to the run
  // that created it.
  const runInsert = await db
    .from("mrpRun")
    .insert({
      companyId: params.companyId,
      rootJobId: params.jobId,
      status: "Running",
      parameters: { locationId: params.locationId },
      createdBy: params.userId
    })
    .select("id")
    .single();

  const mrpRunId: string | null = runInsert.data?.id ?? null;
  result.mrpRunId = mrpRunId;

  if (runInsert.error) {
    result.skipped.push(
      `MRP run could not be recorded (${runInsert.error.message})`
    );
  }

  // Plan A: consume the allocations that match material already issued to the
  // job tree before planning again. Reading `quantityIssued` keeps this
  // idempotent and covers every issue entry point (MES included).
  if (mrpRunId) {
    try {
      await db.rpc("reconcile_mrp_allocations_for_job", {
        p_job_id: params.jobId,
        p_user_id: params.userId
      });
    } catch (reconcileError) {
      result.skipped.push(
        reconcileError instanceof Error
          ? reconcileError.message
          : "allocation reconcile failed"
      );
    }
  }

  const trace = await withMrpTrace(db, {
    companyId: params.companyId,
    userId: params.userId,
    mrpRunId,
    rootJobId: params.jobId,
    salesOrderId: null
  });
  const demandNodeByJobMaterial = new Map<string, string>();
  const supplyNodeByRef = new Map<string, string>();
  // Documents created by this run are already represented by their
  // ChildJob / Supply edge; their allocation rows must not be counted as a
  // second coverage edge (that would double the demand).
  const createdSupplyKeys = new Set<string>();

  // A new run supersedes the open allocations of the previous runs for the same
  // root job: they are released (kept for traceability) and re-allocated below.
  if (mrpRunId) {
    const { data: previousRuns } = await db
      .from("mrpRun")
      .select("id")
      .eq("companyId", params.companyId)
      .eq("rootJobId", params.jobId)
      .neq("id", mrpRunId);

    const previousRunIds = (previousRuns ?? []).map(
      (run: { id: string }) => run.id
    );
    if (previousRunIds.length > 0) {
      await db
        .from("mrpAllocation")
        .update({ status: "Released", updatedBy: params.userId })
        .eq("companyId", params.companyId)
        .in("mrpRunId", previousRunIds)
        .in("status", ["Open", "Partially Consumed"]);
    }
  }

  const supply = createSupplyManager(client, {
    mrpClient: serviceRole,
    companyId: params.companyId,
    companyGroupId: params.companyGroupId,
    locationId: params.locationId,
    userId: params.userId,
    mrpRunId,
    onAllocated: (quantity) => {
      result.allocatedQuantity += quantity;
    }
  });

  const loadJob = async (jobId: string): Promise<JobRow | null> => {
    const { data } = await client
      .from("job")
      .select(
        "id, jobId, itemId, quantity, startDate, dueDate, locationId, salesOrderId, salesOrderLineId"
      )
      .eq("id", jobId)
      .single();
    return (data as JobRow | null) ?? null;
  };

  const loadItems = async (itemIds: string[]) => {
    if (itemIds.length === 0) return new Map<string, ItemRow>();
    const { data } = await client
      .from("item")
      .select(
        "id, readableId, name, type, replenishmentSystem, defaultMethodType, unitOfMeasureCode, notes"
      )
      .in("id", itemIds);
    return new Map((data ?? []).map((item) => [item.id, item as ItemRow]));
  };

  // Make methods that actually have a BOM are the ones that can become jobs.
  const loadMakeMethods = async (itemIds: string[]) => {
    if (itemIds.length === 0)
      return new Map<string, { id: string; hasMaterials: boolean }>();
    const { data: methods } = await client
      .from("activeMakeMethods")
      .select("id, itemId")
      .in("itemId", itemIds);
    const methodList = (methods ?? []).filter(
      (method): method is { id: string; itemId: string } =>
        Boolean(method.id && method.itemId)
    );
    const methodIds = methodList.map((method) => method.id);
    const { data: materials } =
      methodIds.length > 0
        ? await client
            .from("methodMaterial")
            .select("makeMethodId")
            .in("makeMethodId", methodIds)
        : { data: [] as { makeMethodId: string | null }[] };
    const withMaterials = new Set(
      (materials ?? []).map((material) => material.makeMethodId)
    );
    return new Map(
      methodList.map((method) => [
        method.itemId,
        { id: method.id, hasMaterials: withMaterials.has(method.id) }
      ])
    );
  };

  const getRootJobMakeMethodId = async (jobId: string) => {
    const { data } = await client
      .from("jobMakeMethod")
      .select("id")
      .eq("jobId", jobId)
      .is("parentMaterialId", null)
      .maybeSingle();
    return data?.id ?? null;
  };

  const getDirectMaterialRows = async (jobId: string, rootJmmId: string) => {
    const { data } = await client
      .from("jobMaterial")
      .select(
        "id, itemId, quantity, estimatedQuantity, unitOfMeasureCode, methodType, order"
      )
      .eq("jobId", jobId)
      .eq("jobMakeMethodId", rootJmmId)
      .order("order");
    return data ?? [];
  };

  const findLinkedChildJob = async (
    parentJobId: string,
    parentJobMaterialId: string
  ) => {
    const { data } = await client
      .from("job")
      .select("id, jobId, quantity, status, customFields")
      .eq("companyId", params.companyId)
      .eq("customFields->explodedFrom->>parentJobId", parentJobId)
      .eq(
        "customFields->explodedFrom->>parentJobMaterialId",
        parentJobMaterialId
      )
      .not("status", "in", "(Completed,Cancelled)")
      .order("createdAt", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data ?? null;
  };

  /**
   * Remove the sub-assembly that was copied into the parent job for this
   * material: its jobMakeMethod, materials and operations. The parent keeps the
   * material line (demand), which the new child job supplies.
   */
  const detachAssembly = async (parentJobId: string, jobMaterialId: string) => {
    const { data: childJmm } = await client
      .from("jobMakeMethod")
      .select("id")
      .eq("jobId", parentJobId)
      .eq("parentMaterialId", jobMaterialId)
      .maybeSingle();

    if (!childJmm) return 0;

    const jmmIds = [childJmm.id];
    for (let index = 0; index < jmmIds.length; index++) {
      const { data: materials } = await client
        .from("jobMaterial")
        .select("id")
        .eq("jobMakeMethodId", jmmIds[index]);
      const materialIds = (materials ?? []).map((row) => row.id);
      if (materialIds.length === 0) continue;
      const { data: nested } = await client
        .from("jobMakeMethod")
        .select("id")
        .eq("jobId", parentJobId)
        .in("parentMaterialId", materialIds);
      for (const method of nested ?? []) {
        if (!jmmIds.includes(method.id)) jmmIds.push(method.id);
      }
    }

    const { data: operations } = await client
      .from("jobOperation")
      .select("id")
      .in("jobMakeMethodId", jmmIds);
    const operationIds = (operations ?? []).map((operation) => operation.id);

    if (operationIds.length > 0) {
      // Keep the surviving material line, only drop its link to a removed
      // operation; deleting the operations would cascade into jobMaterial.
      await client
        .from("jobMaterial")
        .update({ jobOperationId: null })
        .in("jobOperationId", operationIds);

      const { data: quantities } = await client
        .from("productionQuantity")
        .select("id")
        .in("jobOperationId", operationIds);
      const quantityIds = (quantities ?? []).map((row) => row.id);
      if (quantityIds.length > 0) {
        await client
          .from("jobOperationNote")
          .delete()
          .in("productionQuantityId", quantityIds);
        await client.from("productionQuantity").delete().in("id", quantityIds);
      }

      await client.from("jobOperation").delete().in("id", operationIds);
    }

    await client.from("jobMaterial").delete().in("jobMakeMethodId", jmmIds);

    const { data: methods } = await client
      .from("jobMakeMethod")
      .select("id, trackedEntityId")
      .in("id", jmmIds);
    const trackedEntityIds = (methods ?? [])
      .map((method) => method.trackedEntityId)
      .filter((id): id is string => Boolean(id));
    if (trackedEntityIds.length > 0) {
      await client.from("trackedEntity").delete().in("id", trackedEntityIds);
    }
    await client.from("jobMakeMethod").delete().in("id", jmmIds);

    return jmmIds.length;
  };

  const visit = async (
    job: JobRow,
    depth: number,
    ancestors: Set<string>,
    jobNodeId: string
  ): Promise<void> => {
    if (visitedJobIds.has(job.id)) return;
    visitedJobIds.add(job.id);
    result.maxDepth = Math.max(result.maxDepth, depth);

    if (depth >= MAX_DEPTH) {
      result.skipped.push(
        `${job.jobId}: BOM depth limit (${MAX_DEPTH}) reached`
      );
      return;
    }

    const rootJmmId = await getRootJobMakeMethodId(job.id);
    if (!rootJmmId) {
      result.skipped.push(`${job.jobId}: no make method`);
      return;
    }

    const rows = await getDirectMaterialRows(job.id, rootJmmId);
    if (rows.length === 0) return;

    const itemIds = [...new Set(rows.map((row) => row.itemId))];
    const [items, makeMethods] = await Promise.all([
      loadItems(itemIds),
      loadMakeMethods(itemIds)
    ]);

    for (const row of rows) {
      const item = items.get(row.itemId);
      if (!item) continue;

      const required = Number(row.estimatedQuantity ?? row.quantity ?? 0) || 0;
      if (required <= 0) continue;

      const mrpAttribute = kaimidiMrpAttribute(item.notes);
      if (mrpAttribute === "无需采买") {
        result.skipped.push(
          `${item.readableId}: 无需采买（外协子件），跳过 MRP`
        );
        continue;
      }

      const makeMethod = makeMethods.get(item.id);
      const explicitlyMade = mrpAttribute === "装配" || mrpAttribute === "自制";
      // 装配/自制 must become production orders even when the template gives
      // them no sub-materials; their operations and material list are added
      // manually. Everything else keeps the old "has BOM materials" guard.
      const isMake =
        item.replenishmentSystem !== "Buy" &&
        item.defaultMethodType === "Make to Order" &&
        (Boolean(makeMethod?.hasMaterials) ||
          (explicitlyMade && Boolean(makeMethod)));

      const demandNodeId = trace.addNode({
        parentNodeId: jobNodeId,
        nodeType: "JobMaterial",
        level: depth + 1,
        refId: row.id,
        itemId: item.id,
        itemReadableId: item.readableId,
        quantity: required,
        unitOfMeasureCode: row.unitOfMeasureCode,
        metadata: { isMake }
      });
      demandNodeByJobMaterial.set(row.id, demandNodeId);

      const allocationRef: SupplyAllocationRef = {
        jobId: job.id,
        jobMaterialId: row.id,
        itemId: item.id
      };

      if (isMake && makeMethod) {
        if (ancestors.has(item.id)) {
          result.skipped.push(
            `${job.jobId}: circular BOM reference to ${item.readableId}`
          );
          continue;
        }

        let childJob = await findLinkedChildJob(job.id, row.id);

        // An existing child job already plans this demand; do not net it again.
        // Only a new split has to consume the available supply first.
        let needed = required;
        if (!childJob) {
          const allocated = await supply.allocate(required, allocationRef);
          needed = Math.max(required - allocated, 0);
        }
        let childJobCoverage = 0;

        if (!childJob && needed > 0) {
          const created = await insertJob(
            client,
            {
              itemId: item.id,
              quantity: needed,
              startDate: job.startDate ?? undefined,
              dueDate: job.startDate ?? job.dueDate ?? undefined,
              deadlineType: "Soft Deadline",
              status: "Planned",
              locationId: params.locationId,
              companyId: params.companyId,
              createdBy: params.userId,
              unitOfMeasureCode: item.unitOfMeasureCode || "EA",
              customFields: {
                explodedFrom: {
                  parentJobId: job.id,
                  parentJobReadableId: job.jobId,
                  parentJobMaterialId: row.id,
                  parentItemReadableId: item.readableId
                }
              }
            },
            { skipMethod: true, skipRecalculate: true }
          );

          if (created.error || !created.data) {
            result.skipped.push(
              `${item.readableId}: failed to create job (${created.error?.message ?? "unknown error"})`
            );
            continue;
          }

          // The edge function `get-method` checks `production.update` against
          // the caller JWT; job splits are server driven, the same way the job
          // update/configure actions do it, so use the service role client.
          const method = await upsertJobMethod(serviceRole, "itemToJob", {
            sourceId: item.id,
            targetId: created.data.id,
            companyId: params.companyId,
            userId: params.userId
          });

          if (method.error) {
            result.skipped.push(
              `${item.readableId}: job created but its method failed (${method.error.message ?? "unknown error"})`
            );
            continue;
          }

          const explodedFrom = {
            parentJobId: job.id,
            parentJobReadableId: job.jobId,
            parentJobMaterialId: row.id,
            parentItemReadableId: item.readableId,
            methodLoaded: true
          };
          childJob = {
            id: created.data.id,
            jobId: created.data.jobId,
            quantity: needed,
            status: "Planned",
            customFields: { explodedFrom }
          } as unknown as NonNullable<typeof childJob>;
          await client
            .from("job")
            .update({ customFields: { explodedFrom } })
            .eq("id", created.data.id);

          // The new job produces exactly the unmet quantity of this demand.
          await supply.recordAllocation({
            ...allocationRef,
            requiredQuantity: required,
            allocatedQuantity: needed,
            sourceType: "Production Order",
            sourceId: created.data.id
          });

          childJobCoverage = needed;
          result.createdJobs.push({
            jobId: created.data.jobId,
            itemId: item.id,
            itemReadableId: item.readableId,
            quantity: needed
          });
        } else if (childJob) {
          result.reusedJobs += 1;
          if (Number(childJob.quantity) !== required) {
            await client
              .from("job")
              .update({
                quantity: required,
                updatedBy: params.userId,
                updatedAt: new Date().toISOString()
              })
              .eq("id", childJob.id);
            childJob.quantity = required;
          }

          // A previous run may have created the job but failed to copy its
          // method (for example a permission error in the edge function).
          // Repair it instead of leaving an empty job behind.
          const methodLoaded = Boolean(
            (
              (childJob.customFields as Record<string, any> | null)
                ?.explodedFrom as Record<string, any> | undefined
            )?.methodLoaded
          );
          if (!methodLoaded) {
            const repaired = await upsertJobMethod(serviceRole, "itemToJob", {
              sourceId: item.id,
              targetId: childJob.id,
              companyId: params.companyId,
              userId: params.userId
            });
            if (repaired.error) {
              result.skipped.push(
                `${item.readableId}: existing job ${childJob.jobId} could not load its method (${repaired.error.message ?? "unknown error"})`
              );
              continue;
            }
            await client
              .from("job")
              .update({
                customFields: {
                  ...((childJob.customFields as Record<string, any> | null) ??
                    {}),
                  explodedFrom: {
                    ...(((childJob.customFields as Record<string, any> | null)
                      ?.explodedFrom as Record<string, any> | undefined) ?? {}),
                    methodLoaded: true
                  }
                }
              })
              .eq("id", childJob.id);
          }

          await supply.recordAllocation({
            ...allocationRef,
            requiredQuantity: required,
            allocatedQuantity: required,
            sourceType: "Production Order",
            sourceId: childJob.id
          });
        } else {
          // Covered by stock / open purchase orders: no job is needed, but the
          // copy of this sub-assembly inside the parent job must still go.
          result.detachedAssemblies += await detachAssembly(job.id, row.id);
          continue;
        }

        // The production of this child now lives in its own job.
        result.detachedAssemblies += await detachAssembly(job.id, row.id);

        if (!childJob) continue;

        const childJobNodeId = trace.addNode({
          parentNodeId: demandNodeId,
          nodeType: "Job",
          level: depth + 2,
          refId: childJob.id,
          refReadableId: childJob.jobId,
          itemId: item.id,
          itemReadableId: item.readableId,
          quantity: required,
          unitOfMeasureCode: item.unitOfMeasureCode
        });
        supplyNodeByRef.set(`Production Order:${childJob.id}`, childJobNodeId);
        trace.addEdge({
          fromNodeId: demandNodeId,
          toNodeId: childJobNodeId,
          relation: "ChildJob",
          quantity: childJobCoverage
        });
        if (childJobCoverage > 0) {
          createdSupplyKeys.add(`Production Order:${childJob.id}`);
        }

        const childJobRow = await loadJob(childJob.id);
        if (childJobRow) {
          await visit(
            childJobRow,
            depth + 1,
            new Set([...ancestors, item.id]),
            childJobNodeId
          );
        }
        continue;
      }

      // Buy / inventory item: allocate what we already have and order the rest.
      const allocated = await supply.allocate(required, allocationRef);
      const net = Math.max(required - allocated, 0);

      const existing = demandByItem.get(item.id);
      if (existing) {
        existing.quantity += required;
      } else {
        demandByItem.set(item.id, {
          itemId: item.id,
          itemReadableId: item.readableId,
          description: item.name,
          quantity: required,
          unitOfMeasureCode: item.unitOfMeasureCode || "EA"
        });
      }

      if (net <= 0) continue;

      const requirement = await supply.createPurchaseRequirement({
        itemId: item.id,
        description: item.name,
        unitOfMeasureCode: item.unitOfMeasureCode || "EA",
        quantity: net,
        dueDate: job.startDate ?? job.dueDate ?? undefined,
        jobId: job.id,
        jobMaterialId: row.id
      });

      if (!requirement) continue;

      const requirementNodeId = trace.addNode({
        parentNodeId: demandNodeId,
        nodeType: "PurchaseRequirement",
        level: depth + 2,
        refId: requirement.requirementId,
        refReadableId: requirement.requirementReadableId,
        itemId: item.id,
        itemReadableId: item.readableId,
        quantity: net,
        unitOfMeasureCode: item.unitOfMeasureCode
      });
      supplyNodeByRef.set(
        `Purchase Requirement:${requirement.requirementId}`,
        requirementNodeId
      );
      trace.addEdge({
        fromNodeId: demandNodeId,
        toNodeId: requirementNodeId,
        relation: "Demand",
        quantity: net
      });

      if (
        !result.purchaseRequirements.includes(requirement.requirementReadableId)
      ) {
        result.purchaseRequirements.push(requirement.requirementReadableId);
      }
    }
  };

  const rootJob = await loadJob(params.jobId);
  if (!rootJob) {
    if (mrpRunId) {
      await db
        .from("mrpRun")
        .update({ status: "Failed", updatedBy: params.userId })
        .eq("id", mrpRunId);
    }
    return { ...result, skipped: [`job ${params.jobId} not found`] };
  }

  const rootItem = (await loadItems([rootJob.itemId])).get(rootJob.itemId);
  const rootJobNodeId = trace.addNode({
    nodeType: "Job",
    level: 0,
    refId: rootJob.id,
    refReadableId: rootJob.jobId,
    itemId: rootJob.itemId,
    itemReadableId: rootItem?.readableId ?? null,
    quantity: rootJob.quantity,
    metadata: {
      root: true,
      salesOrderId: rootJob.salesOrderId,
      salesOrderLineId: rootJob.salesOrderLineId
    }
  });
  await visit(
    rootJob,
    0,
    new Set(rootItem ? [rootItem.id] : []),
    rootJobNodeId
  );

  result.purchaseDemands = [...demandByItem.values()];

  let allocationRows: Array<{
    id: string;
    jobMaterialId: string;
    itemId: string;
    sourceType: string;
    sourceId: string | null;
    allocatedQuantity: number;
  }> = [];

  try {
    allocationRows = (await supply.flush()) as typeof allocationRows;
  } catch (flushError) {
    result.skipped.push(
      flushError instanceof Error ? flushError.message : "allocation failed"
    );
  }

  for (const allocation of allocationRows) {
    const demandNodeId = demandNodeByJobMaterial.get(allocation.jobMaterialId);
    if (!demandNodeId) continue;

    const quantity = Number(allocation.allocatedQuantity ?? 0);
    const supplyKey = allocation.sourceId
      ? `${allocation.sourceType}:${allocation.sourceId}`
      : null;
    const isCreatedSupply = Boolean(
      supplyKey && createdSupplyKeys.has(supplyKey)
    );
    const allocationNodeId = trace.addNode({
      // Attach the ledger row under the created document when it was created
      // in this run; otherwise it stays under the demand.
      parentNodeId: isCreatedSupply
        ? (supplyNodeByRef.get(supplyKey as string) ?? demandNodeId)
        : demandNodeId,
      nodeType: "Allocation",
      level: 3,
      refId: allocation.id,
      itemId: allocation.itemId,
      quantity,
      metadata: {
        sourceType: allocation.sourceType,
        sourceId: allocation.sourceId
      }
    });
    if (!isCreatedSupply) {
      trace.addEdge({
        fromNodeId: demandNodeId,
        toNodeId: allocationNodeId,
        relation: "Allocation",
        quantity
      });
    }

    let supplyNodeId = allocation.sourceId
      ? supplyNodeByRef.get(`${allocation.sourceType}:${allocation.sourceId}`)
      : undefined;

    if (!supplyNodeId && allocation.sourceType === "Inventory") {
      const inventoryKey = `Inventory:${allocation.itemId}`;
      supplyNodeId =
        supplyNodeByRef.get(inventoryKey) ??
        trace.addNode({
          nodeType: "Inventory",
          level: 3,
          itemId: allocation.itemId,
          quantity
        });
      supplyNodeByRef.set(inventoryKey, supplyNodeId);
    }

    if (supplyNodeId) {
      trace.addEdge({
        fromNodeId: allocationNodeId,
        toNodeId: supplyNodeId,
        relation: "Supply",
        quantity
      });
    }
  }

  try {
    const traceRunId = await trace.persist();
    if (traceRunId) {
      await validateAndPersistMrpTrace(db, {
        companyId: params.companyId,
        userId: params.userId,
        runId: traceRunId,
        mrpRunId: mrpRunId as string,
        rootJobId: params.jobId,
        nodes: trace.nodes,
        edges: trace.edges
      });
    }
    await db.rpc("cleanup_mrp_trace", { p_days: 90 });
  } catch (traceError) {
    result.skipped.push(
      traceError instanceof Error
        ? `MRP trace failed: ${traceError.message}`
        : "MRP trace failed"
    );
  }

  if (mrpRunId) {
    await db
      .from("mrpRun")
      .update({ status: "Completed", updatedBy: params.userId })
      .eq("id", mrpRunId);
  }

  return result;
}

function createSupplyManager(
  client: SupabaseClient<Database>,
  params: {
    companyId: string;
    companyGroupId: string;
    locationId: string;
    userId: string;
    mrpRunId: string | null;
    mrpClient: SupabaseClient<Database>;
    onAllocated: (quantity: number) => void;
  }
) {
  const db = params.mrpClient as unknown as SupabaseClient<any>;

  const pools = new Map<string, SupplyPool>();
  const pending: Array<{
    jobId: string;
    jobMaterialId: string;
    itemId: string;
    requiredQuantity: number;
    allocatedQuantity: number;
    sourceType: "Inventory" | "Purchase Order" | "Production Order";
    sourceId: string | null;
  }> = [];

  const loadPool = async (itemId: string): Promise<SupplyPool> => {
    const cached = pools.get(itemId);
    if (cached) return cached;

    const pool: SupplyPool = {
      inventory: 0,
      purchaseOrders: [],
      productionOrders: []
    };

    const { data: allocations } = await db
      .from("mrpAllocation")
      .select("sourceType, sourceId, allocatedQuantity, consumedQuantity")
      .eq("companyId", params.companyId)
      .eq("itemId", itemId)
      .in("status", ["Open", "Partially Consumed"]);

    const allocatedBySource = new Map<string, number>();
    let allocatedInventory = 0;
    for (const allocation of allocations ?? []) {
      const quantity =
        Number(allocation.allocatedQuantity ?? 0) -
        Number(allocation.consumedQuantity ?? 0);
      if (quantity <= 0) continue;
      if (allocation.sourceType === "Inventory") {
        allocatedInventory += quantity;
      } else if (allocation.sourceId) {
        allocatedBySource.set(
          allocation.sourceId,
          (allocatedBySource.get(allocation.sourceId) ?? 0) + quantity
        );
      }
    }

    const { data: ledger } = await client
      .from("itemLedger")
      .select("quantity")
      .eq("companyId", params.companyId)
      .eq("itemId", itemId)
      .eq("locationId", params.locationId);

    pool.inventory = Math.max(
      (ledger ?? []).reduce((sum, row) => sum + Number(row.quantity ?? 0), 0) -
        allocatedInventory,
      0
    );

    const { data: openLines } = await client
      .from("openPurchaseOrderLines")
      .select("id, quantityToReceive, dueDate")
      .eq("companyId", params.companyId)
      .eq("itemId", itemId)
      .eq("locationId", params.locationId)
      .order("dueDate", { ascending: true });

    for (const line of openLines ?? []) {
      if (!line.id) continue;
      const remaining =
        Number(line.quantityToReceive ?? 0) -
        (allocatedBySource.get(line.id) ?? 0);
      if (remaining > 0) {
        pool.purchaseOrders.push({
          id: line.id,
          remaining,
          dueDate: line.dueDate ?? null
        });
      }
    }

    const { data: openJobs } = await client
      .from("job")
      .select("id, quantity, quantityComplete, dueDate")
      .eq("companyId", params.companyId)
      .eq("itemId", itemId)
      .eq("locationId", params.locationId)
      .in("status", ["Planned", "Ready", "In Progress", "Paused"])
      .order("dueDate", { ascending: true });

    for (const job of openJobs ?? []) {
      const remaining =
        Number(job.quantity ?? 0) -
        Number(job.quantityComplete ?? 0) -
        (allocatedBySource.get(job.id) ?? 0);
      if (remaining > 0) {
        pool.productionOrders.push({
          id: job.id,
          remaining,
          dueDate: job.dueDate ?? null
        });
      }
    }

    pools.set(itemId, pool);
    return pool;
  };

  const take = (
    pool: { remaining: number },
    sourceType: "Purchase Order" | "Production Order",
    sourceId: string,
    quantity: number,
    ref: SupplyAllocationRef,
    requiredQuantity: number
  ) => {
    const available = Math.max(pool.remaining, 0);
    const allocated = Math.min(quantity, available);
    if (allocated <= 0) return 0;
    pool.remaining -= allocated;
    pending.push({
      jobId: ref.jobId,
      jobMaterialId: ref.jobMaterialId,
      itemId: ref.itemId,
      requiredQuantity,
      allocatedQuantity: allocated,
      sourceType,
      sourceId
    });
    return allocated;
  };

  return {
    async allocate(requiredQuantity: number, ref: SupplyAllocationRef) {
      if (!params.mrpRunId) return 0;

      const pool = await loadPool(ref.itemId);
      let remaining = requiredQuantity;

      if (pool.inventory > 0) {
        const allocated = Math.min(remaining, pool.inventory);
        pool.inventory -= allocated;
        remaining -= allocated;
        pending.push({
          jobId: ref.jobId,
          jobMaterialId: ref.jobMaterialId,
          itemId: ref.itemId,
          requiredQuantity,
          allocatedQuantity: allocated,
          sourceType: "Inventory",
          sourceId: null
        });
      }

      for (const line of pool.purchaseOrders) {
        if (remaining <= 0) break;
        remaining -= take(
          line,
          "Purchase Order",
          line.id,
          remaining,
          ref,
          requiredQuantity
        );
      }

      for (const job of pool.productionOrders) {
        if (remaining <= 0) break;
        remaining -= take(
          job,
          "Production Order",
          job.id,
          remaining,
          ref,
          requiredQuantity
        );
      }

      return requiredQuantity - remaining;
    },

    async recordAllocation(input: {
      jobId: string;
      jobMaterialId: string;
      itemId: string;
      requiredQuantity: number;
      allocatedQuantity: number;
      sourceType: "Purchase Order" | "Production Order";
      sourceId: string;
    }) {
      if (!params.mrpRunId || input.allocatedQuantity <= 0) return;
      pending.push(input);
    },

    async createPurchaseRequirement(input: {
      itemId: string;
      description: string;
      unitOfMeasureCode: string;
      quantity: number;
      dueDate?: string;
      jobId: string;
      jobMaterialId: string;
    }): Promise<{
      requirementId: string;
      requirementReadableId: string;
    } | null> {
      const requirementKey = `JOB:${input.jobId}:${input.jobMaterialId}`;
      const existing = await client
        .from("purchaseRequirement")
        .select("id, requirementId, quantity, status")
        .eq("companyId", params.companyId)
        .eq("requirementKey", requirementKey)
        .maybeSingle();

      if (existing.data) {
        if (
          existing.data.status === "Closed" ||
          existing.data.status === "Cancelled"
        ) {
          return null;
        }

        await client
          .from("purchaseRequirement")
          .update({
            quantity: Math.max(Number(existing.data.quantity), input.quantity),
            requiredDate: input.dueDate ?? null,
            updatedBy: params.userId,
            updatedAt: new Date().toISOString()
          })
          .eq("id", existing.data.id)
          .eq("companyId", params.companyId);

        return {
          requirementId: existing.data.id,
          requirementReadableId: existing.data.requirementId
        };
      }

      const inserted = await client
        .from("purchaseRequirement")
        .insert({
          companyId: params.companyId,
          requirementKey,
          sourceType: "Job",
          sourceDocumentId: input.jobId,
          sourceLineId: input.jobMaterialId,
          jobId: input.jobId,
          jobMaterialId: input.jobMaterialId,
          itemId: input.itemId,
          locationId: params.locationId,
          requiredDate: input.dueDate ?? null,
          quantity: input.quantity,
          unitOfMeasureCode: input.unitOfMeasureCode,
          createdBy: params.userId
        })
        .select("id, requirementId")
        .single();

      if (inserted.error || !inserted.data) return null;

      return {
        requirementId: inserted.data.id,
        requirementReadableId: inserted.data.requirementId
      };
    },
    async flush() {
      // Always return an array: callers iterate the result, and a run without
      // any allocation (no on-hand, no open PO, no open job) is legitimate.
      if (!params.mrpRunId || pending.length === 0) return [];
      const rows = pending.map((allocation) => ({
        mrpRunId: params.mrpRunId,
        companyId: params.companyId,
        jobId: allocation.jobId,
        jobMaterialId: allocation.jobMaterialId,
        itemId: allocation.itemId,
        locationId: params.locationId,
        requiredQuantity: allocation.requiredQuantity,
        allocatedQuantity: allocation.allocatedQuantity,
        sourceType: allocation.sourceType,
        sourceId: allocation.sourceId,
        status: "Open" as const,
        createdBy: params.userId
      }));
      pending.length = 0;
      const inserted = await db
        .from("mrpAllocation")
        .insert(rows)
        .select(
          "id, jobMaterialId, itemId, sourceType, sourceId, allocatedQuantity"
        );
      if (inserted.error) {
        throw new Error(
          `Failed to record allocations: ${inserted.error.message}`
        );
      }
      params.onAllocated(
        rows.reduce((sum, row) => sum + row.allocatedQuantity, 0)
      );
      return inserted.data ?? [];
    }
  };
}
