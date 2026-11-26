import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Pre-flight integrity check for MRP expansion.
 *
 * The check walks the job's BOM tree (one level per make item) and reports
 * blocking errors (the run must not start) and warnings (the run can continue
 * but the data deserves attention). It is used by the "运算检查" button, and by
 * the Create / Release flows as a gate.
 */

export type MrpCheckSeverity = "Error" | "Warning";

export type MrpCheckIssue = {
  severity: MrpCheckSeverity;
  ruleCode: string;
  message: string;
  itemId?: string | null;
  itemReadableId?: string | null;
  refType?: string | null;
  refId?: string | null;
};

export type MrpCheckResult = {
  status: "Passed" | "Warning" | "Failed";
  issues: MrpCheckIssue[];
  errorCount: number;
  warningCount: number;
};

const MAX_DEPTH = 12;

type ItemRow = {
  id: string;
  readableId: string;
  name: string | null;
  type: string;
  active: boolean;
  replenishmentSystem: string;
  defaultMethodType: string;
  unitOfMeasureCode: string | null;
  notes?: unknown;
};

type MaterialRow = {
  id: string;
  itemId: string;
  makeMethodId: string;
  methodType: string;
  quantity: number;
  unitOfMeasureCode: string | null;
  materialMakeMethodId: string | null;
};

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

export async function checkJobForMrp(
  client: SupabaseClient<any>,
  params: { jobId: string; companyId: string }
): Promise<MrpCheckResult> {
  const db = client;
  const issues: MrpCheckIssue[] = [];

  const add = (issue: MrpCheckIssue) => issues.push(issue);

  const job = await db
    .from("job")
    .select("id, jobId, itemId, quantity, locationId, status")
    .eq("id", params.jobId)
    .eq("companyId", params.companyId)
    .maybeSingle();

  if (job.error || !job.data) {
    add({
      severity: "Error",
      ruleCode: "JOB_MISSING",
      message: `工单 ${params.jobId} 不存在或不属于当前公司`
    });
    return summarize(issues);
  }

  const jobRow = job.data as {
    id: string;
    jobId: string;
    itemId: string;
    quantity: number;
    locationId: string | null;
  };

  if (!jobRow.locationId) {
    add({
      severity: "Error",
      ruleCode: "JOB_LOCATION_MISSING",
      message: "工单缺少生产地点"
    });
  }

  if (!(Number(jobRow.quantity) > 0)) {
    add({
      severity: "Error",
      ruleCode: "JOB_QUANTITY_INVALID",
      message: "工单数量必须大于 0"
    });
  }

  const rootItem = await loadItems(db, [jobRow.itemId]);
  const root = rootItem.get(jobRow.itemId);
  if (!root) {
    add({
      severity: "Error",
      ruleCode: "ROOT_ITEM_MISSING",
      message: "工单零件在物料表中不存在"
    });
    return summarize(issues);
  }
  if (!root.active) {
    add({
      severity: "Error",
      ruleCode: "ROOT_ITEM_INACTIVE",
      message: `工单零件 ${root.readableId} 已停用`
    });
  }
  if (!root.unitOfMeasureCode) {
    add({
      severity: "Error",
      ruleCode: "ROOT_ITEM_UOM_MISSING",
      message: `工单零件 ${root.readableId} 缺少计量单位`
    });
  }

  const rootMakeMethod = await db
    .from("jobMakeMethod")
    .select("id")
    .eq("jobId", params.jobId)
    .is("parentMaterialId", null)
    .maybeSingle();

  if (rootMakeMethod.error || !rootMakeMethod.data) {
    add({
      severity: "Error",
      ruleCode: "JOB_METHOD_MISSING",
      message: "工单没有制造方法（jobMakeMethod）"
    });
  }

  const expanded = new Set<string>();
  const revisionWarnings = new Set<string>();
  const queue: Array<{
    item: ItemRow;
    depth: number;
    path: Set<string>;
    parentReadableId: string | null;
  }> = [
    { item: root, depth: 0, path: new Set([root.id]), parentReadableId: null }
  ];

  while (queue.length > 0) {
    const node = queue.shift()!;

    if (node.depth > MAX_DEPTH) {
      add({
        severity: "Error",
        ruleCode: "BOM_DEPTH_EXCEEDED",
        message: `BOM 层级超过 ${MAX_DEPTH} 层（${node.item.readableId}）`,
        itemId: node.item.id,
        itemReadableId: node.item.readableId
      });
      continue;
    }

    const isMake =
      node.item.replenishmentSystem !== "Buy" &&
      node.item.defaultMethodType === "Make to Order";

    if (!isMake) {
      if (node.depth === 0) {
        add({
          severity: "Warning",
          ruleCode: "ROOT_ITEM_NOT_MANUFACTURED",
          message: `工单零件 ${node.item.readableId} 当前不是制造件`,
          itemId: node.item.id,
          itemReadableId: node.item.readableId
        });
      }
      continue;
    }

    if (expanded.has(node.item.id)) continue;
    expanded.add(node.item.id);

    const method = await getActiveMakeMethod(db, node.item.id);
    if (!method) {
      add({
        severity: "Error",
        ruleCode: "MAKE_WITHOUT_METHOD",
        message: `制造件 ${node.item.readableId} 没有有效的制造方法`,
        itemId: node.item.id,
        itemReadableId: node.item.readableId
      });
      continue;
    }

    const materials = await getMethodMaterials(db, method.id);
    if (materials.length === 0) {
      // Kaimidi 自制/装配 parts may intentionally have no BOM materials; the
      // material list and operations are added manually on the production
      // order, so an empty method must not block the MRP run.
      const mrpAttribute = kaimidiMrpAttribute(node.item.notes);
      const manuallyBuilt = mrpAttribute === "自制" || mrpAttribute === "装配";
      add({
        severity: manuallyBuilt ? "Warning" : "Error",
        ruleCode: "MAKE_METHOD_WITHOUT_MATERIALS",
        message: manuallyBuilt
          ? `制造件 ${node.item.readableId} 的制造方法没有材料（${mrpAttribute}件可按手工用料清单建单）`
          : `制造件 ${node.item.readableId} 的制造方法没有材料（BOM 为空）`,
        itemId: node.item.id,
        itemReadableId: node.item.readableId,
        refType: "makeMethod",
        refId: method.id
      });
      if (!manuallyBuilt) continue;
    }

    const operationCount = await getMethodOperationCount(db, method.id);
    if (operationCount === 0) {
      add({
        severity: "Warning",
        ruleCode: "MAKE_WITHOUT_OPERATIONS",
        message: `制造件 ${node.item.readableId} 的制造方法没有工序（可以建单，但无法排程/报工）`,
        itemId: node.item.id,
        itemReadableId: node.item.readableId,
        refType: "makeMethod",
        refId: method.id
      });
    }

    const childIds = [...new Set(materials.map((row) => row.itemId))];
    const childItems = await loadItems(db, childIds);
    const childMakeMethods = await loadActiveMakeMethods(db, childIds);
    const supplierItemIds = await loadSupplierItemIds(db, childIds);
    const duplicateRevisions = await loadDuplicateRevisions(
      db,
      params.companyId,
      [...new Set(childIds)]
    );

    for (const row of materials) {
      const child = childItems.get(row.itemId);
      if (!child) {
        add({
          severity: "Error",
          ruleCode: "MATERIAL_ITEM_MISSING",
          message: `BOM 行引用的零件 ${row.itemId} 在物料表中不存在`,
          refType: "methodMaterial",
          refId: row.id
        });
        continue;
      }

      if (!child.active) {
        add({
          severity: "Error",
          ruleCode: "MATERIAL_ITEM_INACTIVE",
          message: `子件 ${child.readableId} 已停用（父件 ${node.item.readableId}）`,
          itemId: child.id,
          itemReadableId: child.readableId,
          refType: "methodMaterial",
          refId: row.id
        });
      }

      if (!row.unitOfMeasureCode) {
        add({
          severity: "Error",
          ruleCode: "MATERIAL_UOM_MISSING",
          message: `子件 ${child.readableId} 的 BOM 行缺少计量单位`,
          itemId: child.id,
          itemReadableId: child.readableId,
          refType: "methodMaterial",
          refId: row.id
        });
      }

      if (!(Number(row.quantity) > 0)) {
        add({
          severity: "Error",
          ruleCode: "MATERIAL_QUANTITY_INVALID",
          message: `子件 ${child.readableId} 的 BOM 数量必须大于 0`,
          itemId: child.id,
          itemReadableId: child.readableId,
          refType: "methodMaterial",
          refId: row.id
        });
      }

      if (
        duplicateRevisions.has(child.readableId) &&
        !revisionWarnings.has(child.readableId)
      ) {
        revisionWarnings.add(child.readableId);
        add({
          severity: "Warning",
          ruleCode: "ITEM_MULTIPLE_REVISIONS",
          message: `物料 ${child.readableId} 存在多个 revision，请确认 BOM 指向的版本`,
          itemId: child.id,
          itemReadableId: child.readableId
        });
      }

      const childIsMake =
        child.replenishmentSystem !== "Buy" &&
        child.defaultMethodType === "Make to Order";

      if (row.methodType === "Make to Order" && !childIsMake) {
        add({
          severity: "Warning",
          ruleCode: "METHOD_TYPE_MISMATCH",
          message: `BOM 行方法类型与零件不一致：${child.readableId} 是采购件，BOM 行却是 Make to Order`,
          itemId: child.id,
          itemReadableId: child.readableId,
          refType: "methodMaterial",
          refId: row.id
        });
      }

      if (childIsMake) {
        const childMethod = childMakeMethods.get(child.id);
        if (!childMethod) {
          add({
            severity: "Error",
            ruleCode: "MAKE_WITHOUT_METHOD",
            message: `制造件 ${child.readableId} 没有有效的制造方法（父件 ${node.item.readableId}）`,
            itemId: child.id,
            itemReadableId: child.readableId,
            refType: "methodMaterial",
            refId: row.id
          });
          continue;
        }

        if (!row.materialMakeMethodId) {
          add({
            severity: "Warning",
            ruleCode: "MATERIAL_MAKE_METHOD_MISSING",
            message: `BOM 行未记录子件制造方法（${child.readableId}），运行时会自动解析`,
            itemId: child.id,
            itemReadableId: child.readableId,
            refType: "methodMaterial",
            refId: row.id
          });
        }

        if (node.path.has(child.id)) {
          add({
            severity: "Error",
            ruleCode: "BOM_CYCLE",
            message: `BOM 存在循环引用：${child.readableId} 出现在自身的祖先路径上`,
            itemId: child.id,
            itemReadableId: child.readableId,
            refType: "methodMaterial",
            refId: row.id
          });
          continue;
        }

        queue.push({
          item: child,
          depth: node.depth + 1,
          path: new Set([...node.path, child.id]),
          parentReadableId: node.item.readableId
        });
      } else if (!supplierItemIds.has(child.id)) {
        add({
          severity: "Warning",
          ruleCode: "BUY_WITHOUT_SUPPLIER",
          message: `采购件 ${child.readableId} 没有供应商（允许建无供应商采购单，后续再指派）`,
          itemId: child.id,
          itemReadableId: child.readableId,
          refType: "methodMaterial",
          refId: row.id
        });
      }
    }
  }

  return summarize(issues);
}

function summarize(issues: MrpCheckIssue[]): MrpCheckResult {
  const errorCount = issues.filter(
    (issue) => issue.severity === "Error"
  ).length;
  const warningCount = issues.filter(
    (issue) => issue.severity === "Warning"
  ).length;

  return {
    status: errorCount > 0 ? "Failed" : warningCount > 0 ? "Warning" : "Passed",
    issues,
    errorCount,
    warningCount
  };
}

async function loadItems(
  db: SupabaseClient<any>,
  itemIds: string[]
): Promise<Map<string, ItemRow>> {
  if (itemIds.length === 0) return new Map();
  const { data } = await db
    .from("item")
    .select(
      "id, readableId, name, type, active, replenishmentSystem, defaultMethodType, unitOfMeasureCode, notes"
    )
    .in("id", itemIds);
  return new Map((data ?? []).map((item: ItemRow) => [item.id, item]));
}

async function getActiveMakeMethod(
  db: SupabaseClient<any>,
  itemId: string
): Promise<{ id: string } | null> {
  const { data } = await db
    .from("activeMakeMethods")
    .select("id")
    .eq("itemId", itemId)
    .maybeSingle();
  return data ?? null;
}

async function loadActiveMakeMethods(
  db: SupabaseClient<any>,
  itemIds: string[]
): Promise<Map<string, { id: string }>> {
  if (itemIds.length === 0) return new Map();
  const { data } = await db
    .from("activeMakeMethods")
    .select("id, itemId")
    .in("itemId", itemIds);
  return new Map(
    (data ?? [])
      .filter(
        (row: { id: string | null; itemId: string | null }) =>
          row.id && row.itemId
      )
      .map((row: { id: string; itemId: string }) => [
        row.itemId,
        { id: row.id }
      ])
  );
}

async function getMethodMaterials(
  db: SupabaseClient<any>,
  makeMethodId: string
): Promise<MaterialRow[]> {
  const { data } = await db
    .from("methodMaterial")
    .select(
      "id, itemId, makeMethodId, methodType, quantity, unitOfMeasureCode, materialMakeMethodId"
    )
    .eq("makeMethodId", makeMethodId)
    .order("order");
  return (data ?? []).map((row: MaterialRow) => ({
    ...row,
    quantity: Number(row.quantity)
  }));
}

async function getMethodOperationCount(
  db: SupabaseClient<any>,
  makeMethodId: string
): Promise<number> {
  const { count } = await db
    .from("methodOperation")
    .select("id", { count: "exact", head: true })
    .eq("makeMethodId", makeMethodId);
  return count ?? 0;
}

async function loadSupplierItemIds(
  db: SupabaseClient<any>,
  itemIds: string[]
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const [{ data: parts }, { data: replenishments }] = await Promise.all([
    db
      .from("supplierPart")
      .select("itemId")
      .in("itemId", itemIds)
      .eq("active", true),
    db
      .from("itemReplenishment")
      .select("itemId, preferredSupplierId")
      .in("itemId", itemIds)
      .not("preferredSupplierId", "is", null)
  ]);

  const set = new Set<string>();
  for (const part of parts ?? []) set.add(part.itemId);
  for (const row of replenishments ?? []) set.add(row.itemId);
  return set;
}

async function loadDuplicateRevisions(
  db: SupabaseClient<any>,
  companyId: string,
  itemIds: string[]
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const { data: items } = await db
    .from("item")
    .select("readableId")
    .in("id", itemIds);
  const codes = [
    ...new Set(
      (items ?? []).map((row: { readableId: string }) => row.readableId)
    )
  ];
  if (codes.length === 0) return new Set();

  const { data: all } = await db
    .from("item")
    .select("readableId")
    .eq("companyId", companyId)
    .eq("type", "Part")
    .in("readableId", codes);

  const counts = new Map<string, number>();
  for (const row of all ?? []) {
    counts.set(row.readableId, (counts.get(row.readableId) ?? 0) + 1);
  }
  return new Set(
    [...counts.entries()].filter(([, count]) => count > 1).map(([code]) => code)
  );
}

export function formatMrpCheckMessage(result: MrpCheckResult): string | null {
  if (result.issues.length === 0) return null;
  const top = result.issues.slice(0, 3).map((issue) => {
    const label = issue.severity === "Error" ? "错误" : "提示";
    return `${label}[${issue.ruleCode}] ${issue.message}`;
  });
  const suffix =
    result.issues.length > 3 ? `；另有 ${result.issues.length - 3} 条` : "";
  return `${top.join("；")}${suffix}`;
}

export async function persistMrpCheck(
  client: SupabaseClient<any>,
  params: {
    jobId: string;
    companyId: string;
    userId: string;
    result: MrpCheckResult;
  }
) {
  const message = formatMrpCheckMessage(params.result);
  const jobUpdate = await client
    .from("job")
    .update({
      mrpCheckStatus: params.result.status,
      mrpCheckMessage: message,
      mrpCheckedAt: new Date().toISOString(),
      updatedBy: params.userId,
      updatedAt: new Date().toISOString()
    })
    .eq("id", params.jobId)
    .eq("companyId", params.companyId);

  if (jobUpdate.error) {
    return { message, error: jobUpdate.error };
  }

  const report = await client.from("jobMrpCheck").insert({
    jobId: params.jobId,
    companyId: params.companyId,
    status: params.result.status,
    errorCount: params.result.errorCount,
    warningCount: params.result.warningCount,
    issues: params.result.issues,
    checkedBy: params.userId
  });

  return { message, error: report.error };
}

/**
 * True when every direct material of the job is already covered by a child job
 * or by open allocations (purchase/production/inventory). Used to keep Create
 * idempotent: a fully covered job must not allocate the same demand twice.
 */
export async function isJobFullyCovered(
  client: SupabaseClient<any>,
  params: { jobId: string; companyId: string }
): Promise<boolean> {
  const job = await client
    .from("job")
    .select("id, quantity")
    .eq("id", params.jobId)
    .eq("companyId", params.companyId)
    .maybeSingle();
  if (job.error || !job.data) return false;

  const jobQuantity = Number(job.data.quantity ?? 0);
  const rootMethod = await client
    .from("jobMakeMethod")
    .select("id")
    .eq("jobId", params.jobId)
    .is("parentMaterialId", null)
    .maybeSingle();
  if (rootMethod.error || !rootMethod.data) return false;

  const materials = await client
    .from("jobMaterial")
    .select("id, quantity")
    .eq("jobId", params.jobId)
    .eq("jobMakeMethodId", rootMethod.data.id);

  const rows = (materials.data ?? []) as { id: string; quantity: number }[];
  if (rows.length === 0) return true;

  const materialIds = rows.map((row) => row.id);

  const allocations = await client
    .from("mrpAllocation")
    .select("jobMaterialId, allocatedQuantity, sourceType, sourceId")
    .in("jobMaterialId", materialIds)
    .in("status", ["Open", "Partially Consumed"]);

  // A closed purchase order or cancelled/closed job can no longer supply its
  // allocation. Ignore those rows so the demand is planned again instead of
  // being considered covered by a dead document.
  const poLineIds = (allocations.data ?? [])
    .filter((allocation: any) => allocation.sourceType === "Purchase Order")
    .map((allocation: any) => allocation.sourceId)
    .filter((id: string | null): id is string => Boolean(id));
  const productionJobIds = (allocations.data ?? [])
    .filter((allocation: any) => allocation.sourceType === "Production Order")
    .map((allocation: any) => allocation.sourceId)
    .filter((id: string | null): id is string => Boolean(id));

  const deadAllocationKeys = new Set<string>();

  if (poLineIds.length > 0) {
    const { data: poLines } = await client
      .from("purchaseOrderLine")
      .select("id, purchaseOrderId")
      .in("id", poLineIds);
    const poIds = [
      ...new Set((poLines ?? []).map((line: any) => line.purchaseOrderId))
    ];
    if (poIds.length > 0) {
      const { data: purchaseOrders } = await client
        .from("purchaseOrder")
        .select("id, status")
        .in("id", poIds);
      const deadPoIds = new Set(
        (purchaseOrders ?? [])
          .filter((order: any) =>
            ["Closed", "Cancelled"].includes(order.status)
          )
          .map((order: any) => order.id)
      );
      for (const line of poLines ?? []) {
        if (deadPoIds.has(line.purchaseOrderId)) {
          deadAllocationKeys.add(`Purchase Order:${line.id}`);
        }
      }
    }
  }

  if (productionJobIds.length > 0) {
    const { data: productionJobs } = await client
      .from("job")
      .select("id, status")
      .in("id", productionJobIds);
    for (const job of productionJobs ?? []) {
      if (["Closed", "Cancelled"].includes(job.status)) {
        deadAllocationKeys.add(`Production Order:${job.id}`);
      }
    }
  }

  const allocatedByMaterial = new Map<string, number>();
  for (const allocation of allocations.data ?? []) {
    if (
      allocation.sourceId &&
      deadAllocationKeys.has(`${allocation.sourceType}:${allocation.sourceId}`)
    ) {
      continue;
    }
    allocatedByMaterial.set(
      allocation.jobMaterialId,
      (allocatedByMaterial.get(allocation.jobMaterialId) ?? 0) +
        Number(allocation.allocatedQuantity ?? 0)
    );
  }

  const childJobs = await client
    .from("job")
    .select("id, quantity, customFields, status")
    .eq("companyId", params.companyId)
    .not("status", "in", "(Completed,Cancelled)");

  const childQuantityByMaterial = new Map<string, number>();
  for (const child of childJobs.data ?? []) {
    const parentMaterialId = (child.customFields as any)?.explodedFrom
      ?.parentJobMaterialId;
    if (!parentMaterialId) continue;
    childQuantityByMaterial.set(
      parentMaterialId,
      (childQuantityByMaterial.get(parentMaterialId) ?? 0) +
        Number(child.quantity ?? 0)
    );
  }

  for (const row of rows) {
    const required = Number(row.quantity ?? 0) * jobQuantity;
    if (!(required > 0)) continue;
    const covered =
      (allocatedByMaterial.get(row.id) ?? 0) +
      (childQuantityByMaterial.get(row.id) ?? 0);
    if (covered + 0.000001 < required) return false;
  }

  return true;
}
