import type { SupabaseClient } from "@supabase/supabase-js";
import type { TraceEdge, TraceNode } from "./mrp-trace.server";

export type MrpTraceMaterialDetailType =
  | "Job"
  | "PurchaseOrderLine"
  | "Inventory";

export type MrpTraceMaterialDetail = {
  type: MrpTraceMaterialDetailType;
  source: "created" | "allocated" | "root";
  refId: string | null;
  parentId: string | null;
  readableId: string | null;
  quantity: number;
};

export type MrpTraceMaterialRow = {
  itemId: string | null;
  itemReadableId: string | null;
  itemName: string | null;
  itemType: string | null;
  unitOfMeasureCode: string | null;
  category: "Make" | "Buy";
  demandQuantity: number;
  producedQuantity: number;
  purchasedQuantity: number;
  inventoryQuantity: number;
  otherQuantity: number;
  detail: MrpTraceMaterialDetail[];
  delta: number;
  status: "Balanced" | "UnderCovered" | "OverCovered";
};

type Accumulator = MrpTraceMaterialRow & {
  detailIndex: Map<string, MrpTraceMaterialDetail>;
};

const EPSILON = 0.000001;

/**
 * Builds the "material correspondence" summary of one MRP trace:
 * demand per item, split by production/purchase coverage, with the exact
 * document quantities behind each number.
 */
export async function buildMrpTraceMaterials(
  db: SupabaseClient<any>,
  params: {
    companyId: string;
    nodes: TraceNode[];
    edges: TraceEdge[];
  }
): Promise<MrpTraceMaterialRow[]> {
  const { nodes, edges } = params;

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, TraceEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.fromNodeId) ?? [];
    list.push(edge);
    outgoing.set(edge.fromNodeId, list);
  }

  const demandNodes = nodes.filter((node) => node.nodeType === "JobMaterial");
  const allocationNodes = nodes.filter(
    (node) => node.nodeType === "Allocation"
  );
  const rootJobNode = nodes.find(
    (node) => node.nodeType === "Job" && node.metadata?.root === true
  );

  const itemIds = new Set<string>();
  for (const node of demandNodes) if (node.itemId) itemIds.add(node.itemId);
  if (rootJobNode?.itemId) itemIds.add(rootJobNode.itemId);

  const purchaseLineIds: string[] = [];
  const productionOrderIds: string[] = [];

  // Created purchase lines also need their order id for the detail links.
  for (const node of nodes) {
    if (node.nodeType === "PurchaseOrderLine" && node.refId) {
      purchaseLineIds.push(node.refId);
    }
  }
  for (const node of allocationNodes) {
    const meta = (node.metadata ?? {}) as {
      sourceType?: string;
      sourceId?: string | null;
    };
    if (!meta.sourceId) continue;
    if (meta.sourceType === "Purchase Order")
      purchaseLineIds.push(meta.sourceId);
    if (meta.sourceType === "Production Order")
      productionOrderIds.push(meta.sourceId);
  }

  const [itemsResult, purchaseLinesResult, jobsResult] = await Promise.all([
    itemIds.size > 0
      ? db
          .from("item")
          .select("id, readableId, name, type, unitOfMeasureCode")
          .in("id", [...itemIds])
      : Promise.resolve({ data: [] as any[] }),
    purchaseLineIds.length > 0
      ? db
          .from("purchaseOrderLine")
          .select("id, purchaseOrderId")
          .in("id", purchaseLineIds)
      : Promise.resolve({ data: [] as any[] }),
    productionOrderIds.length > 0
      ? db.from("job").select("id, jobId").in("id", productionOrderIds)
      : Promise.resolve({ data: [] as any[] })
  ]);

  const itemInfo = new Map<
    string,
    {
      readableId: string | null;
      name: string | null;
      type: string | null;
      uom: string | null;
    }
  >();
  for (const row of itemsResult.data ?? []) {
    itemInfo.set(row.id, {
      readableId: row.readableId ?? null,
      name: row.name ?? null,
      type: row.type ?? null,
      uom: row.unitOfMeasureCode ?? null
    });
  }

  const purchaseOrderIdByLine = new Map<string, string>();
  for (const row of purchaseLinesResult.data ?? []) {
    if (row.purchaseOrderId)
      purchaseOrderIdByLine.set(row.id, row.purchaseOrderId);
  }
  const purchaseOrderIds = [...new Set(purchaseOrderIdByLine.values())];
  const purchaseOrderReadable = new Map<string, string>();
  if (purchaseOrderIds.length > 0) {
    const { data } = await db
      .from("purchaseOrder")
      .select("id, purchaseOrderId")
      .in("id", purchaseOrderIds);
    for (const row of data ?? []) {
      if (row.purchaseOrderId)
        purchaseOrderReadable.set(row.id, row.purchaseOrderId);
    }
  }

  const jobReadable = new Map<string, string>();
  for (const row of jobsResult.data ?? []) {
    if (row.jobId) jobReadable.set(row.id, row.jobId);
  }

  const accumulators = new Map<string, Accumulator>();
  const keyOf = (node: TraceNode) =>
    node.itemId ?? `item:${node.itemReadableId ?? node.id}`;

  const getAccumulator = (node: TraceNode, isMake: boolean) => {
    const key = keyOf(node);
    let acc = accumulators.get(key);
    if (!acc) {
      const info = node.itemId ? itemInfo.get(node.itemId) : undefined;
      acc = {
        itemId: node.itemId ?? null,
        itemReadableId: info?.readableId ?? node.itemReadableId ?? null,
        itemName: info?.name ?? null,
        itemType: info?.type ?? null,
        unitOfMeasureCode: node.unitOfMeasureCode ?? info?.uom ?? null,
        category: isMake ? "Make" : "Buy",
        demandQuantity: 0,
        producedQuantity: 0,
        purchasedQuantity: 0,
        inventoryQuantity: 0,
        otherQuantity: 0,
        detail: [],
        detailIndex: new Map(),
        delta: 0,
        status: "Balanced"
      };
      accumulators.set(key, acc);
    }
    return acc;
  };

  const addDetail = (acc: Accumulator, detail: MrpTraceMaterialDetail) => {
    if (!(detail.quantity > 0)) return;
    const key = `${detail.type}:${detail.source}:${detail.refId ?? "none"}`;
    const existing = acc.detailIndex.get(key);
    if (existing) {
      existing.quantity += detail.quantity;
    } else {
      acc.detailIndex.set(key, detail);
      acc.detail.push(detail);
    }
    if (detail.type === "Job") acc.producedQuantity += detail.quantity;
    else if (detail.type === "PurchaseOrderLine")
      acc.purchasedQuantity += detail.quantity;
    else if (detail.type === "Inventory")
      acc.inventoryQuantity += detail.quantity;
    else acc.otherQuantity += detail.quantity;
  };

  for (const node of demandNodes) {
    const isMake = Boolean(node.metadata?.isMake);
    const acc = getAccumulator(node, isMake);
    acc.demandQuantity += Number(node.quantity ?? 0);

    // A document created in this run can appear both as a ChildJob/Supply edge
    // and as an allocation ledger row; keep it once per demand line.
    const localDetails: MrpTraceMaterialDetail[] = [];
    const localIndex = new Map<string, number>();
    const addLocal = (detail: MrpTraceMaterialDetail) => {
      if (!(detail.quantity > 0)) return;
      if (detail.type === "Inventory") {
        localDetails.push(detail);
        return;
      }
      const key = `${detail.type}:${detail.refId ?? "none"}`;
      const index = localIndex.get(key);
      if (index === undefined) {
        localIndex.set(key, localDetails.length);
        localDetails.push(detail);
        return;
      }
      const existing = localDetails[index];
      if (existing.source === "allocated" && detail.source !== "allocated") {
        localDetails[index] = detail;
      }
    };

    for (const edge of outgoing.get(node.id) ?? []) {
      const quantity = Number(edge.quantity ?? 0);
      if (!(quantity > 0)) continue;
      const target = nodeById.get(edge.toNodeId);

      if (edge.relation === "ChildJob" && target?.nodeType === "Job") {
        addLocal({
          type: "Job",
          source: "created",
          refId: target.refId ?? null,
          parentId: null,
          readableId: target.refReadableId ?? null,
          quantity
        });
        continue;
      }

      if (
        edge.relation === "Supply" &&
        target?.nodeType === "PurchaseOrderLine"
      ) {
        addLocal({
          type: "PurchaseOrderLine",
          source: "created",
          refId: target.refId ?? null,
          parentId: null,
          readableId: target.refReadableId ?? null,
          quantity
        });
        continue;
      }

      if (edge.relation === "Allocation" && target?.nodeType === "Allocation") {
        const meta = (target.metadata ?? {}) as {
          sourceType?: string;
          sourceId?: string | null;
        };
        if (meta.sourceType === "Inventory") {
          addLocal({
            type: "Inventory",
            source: "allocated",
            refId: meta.sourceId ?? null,
            parentId: null,
            readableId: null,
            quantity
          });
        } else if (meta.sourceType === "Purchase Order" && meta.sourceId) {
          addLocal({
            type: "PurchaseOrderLine",
            source: "allocated",
            refId: meta.sourceId,
            parentId: purchaseOrderIdByLine.get(meta.sourceId) ?? null,
            readableId:
              purchaseOrderReadable.get(
                purchaseOrderIdByLine.get(meta.sourceId) ?? ""
              ) ?? null,
            quantity
          });
        } else if (meta.sourceType === "Production Order" && meta.sourceId) {
          addLocal({
            type: "Job",
            source: "allocated",
            refId: meta.sourceId,
            parentId: null,
            readableId: jobReadable.get(meta.sourceId) ?? null,
            quantity
          });
        } else {
          acc.otherQuantity += quantity;
        }
      }
    }

    for (const detail of localDetails) {
      addDetail(acc, detail);
    }
  }

  // The root job itself is the production document for the top-level item.
  if (rootJobNode) {
    const acc = getAccumulator(rootJobNode, true);
    const quantity = Number(rootJobNode.quantity ?? 0);
    acc.demandQuantity += quantity;
    addDetail(acc, {
      type: "Job",
      source: "root",
      refId: rootJobNode.refId ?? null,
      parentId: null,
      readableId: rootJobNode.refReadableId ?? null,
      quantity
    });
  }

  const rows = [...accumulators.values()].map((acc) => {
    const covered =
      acc.producedQuantity +
      acc.purchasedQuantity +
      acc.inventoryQuantity +
      acc.otherQuantity;
    const delta = acc.demandQuantity - covered;
    const status =
      Math.abs(delta) <= EPSILON
        ? "Balanced"
        : delta > 0
          ? "UnderCovered"
          : "OverCovered";
    const { detailIndex: _detailIndex, ...rest } = acc;
    return { ...rest, delta, status } as MrpTraceMaterialRow;
  });

  return rows.sort((a, b) => {
    if (a.category !== b.category) return a.category === "Make" ? -1 : 1;
    return (a.itemReadableId ?? "").localeCompare(b.itemReadableId ?? "");
  });
}

export async function loadMrpTraceMaterials(
  db: SupabaseClient<any>,
  params: {
    runId: string;
    companyId: string;
    nodes: TraceNode[];
    edges: TraceEdge[];
  }
): Promise<MrpTraceMaterialRow[]> {
  const { data, error } = await db
    .from("mrpTraceMaterial")
    .select("*")
    .eq("runId", params.runId)
    .eq("companyId", params.companyId)
    .order("category", { ascending: true })
    .order("itemReadableId", { ascending: true });

  if (!error && (data ?? []).length > 0) {
    return (data ?? []).map((row: any) => ({
      itemId: row.itemId ?? null,
      itemReadableId: row.itemReadableId ?? null,
      itemName: row.itemName ?? null,
      itemType: row.itemType ?? null,
      unitOfMeasureCode: row.unitOfMeasureCode ?? null,
      category: row.category === "Buy" ? "Buy" : "Make",
      demandQuantity: Number(row.demandQuantity ?? 0),
      producedQuantity: Number(row.producedQuantity ?? 0),
      purchasedQuantity: Number(row.purchasedQuantity ?? 0),
      inventoryQuantity: Number(row.inventoryQuantity ?? 0),
      otherQuantity: Number(row.otherQuantity ?? 0),
      detail: (row.detail ?? []) as MrpTraceMaterialDetail[],
      delta: Number(row.delta ?? 0),
      status: row.status ?? "Balanced"
    }));
  }

  // Older runs (created before the material summary existed) are computed on
  // the fly from their immutable nodes/edges.
  return buildMrpTraceMaterials(db, {
    companyId: params.companyId,
    nodes: params.nodes,
    edges: params.edges
  });
}
