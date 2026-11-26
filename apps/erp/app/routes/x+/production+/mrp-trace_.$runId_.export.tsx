import { requirePermissions } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";
import * as XLSX from "xlsx";
import { loadMrpTraceMaterials } from "~/modules/production/mrp-trace-materials.server";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "production",
    role: "employee"
  });

  const runId = params.runId;
  if (!runId) throw new Error("runId is required");

  const db = client as any;
  const [run, nodes, edges, checks] = await Promise.all([
    db
      .from("mrpTraceRun")
      .select("*")
      .eq("id", runId)
      .eq("companyId", companyId)
      .maybeSingle(),
    db
      .from("mrpTraceNode")
      .select("*")
      .eq("runId", runId)
      .eq("companyId", companyId)
      .order("level", { ascending: true })
      .order("sortOrder", { ascending: true }),
    db
      .from("mrpTraceEdge")
      .select("*")
      .eq("runId", runId)
      .eq("companyId", companyId),
    db
      .from("mrpTraceCheck")
      .select("*")
      .eq("runId", runId)
      .eq("companyId", companyId)
  ]);

  if (!run.data) {
    throw new Response("Not found", { status: 404 });
  }

  const workbook = XLSX.utils.book_new();

  const summary = [
    { key: "runId", value: run.data.id },
    { key: "mrpRunId", value: run.data.mrpRunId ?? "" },
    { key: "rootJobId", value: run.data.rootJobId ?? "" },
    { key: "createdAt", value: run.data.createdAt },
    { key: "nodeCount", value: run.data.nodeCount },
    { key: "passCount", value: run.data.passCount },
    { key: "warningCount", value: run.data.warningCount },
    { key: "errorCount", value: run.data.errorCount }
  ];
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(summary),
    "Summary"
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      (nodes.data ?? []).map((node: any) => ({
        level: node.level,
        nodeType: node.nodeType,
        refId: node.refId ?? "",
        refReadableId: node.refReadableId ?? "",
        itemId: node.itemId ?? "",
        itemReadableId: node.itemReadableId ?? "",
        quantity: Number(node.quantity ?? 0),
        unitOfMeasureCode: node.unitOfMeasureCode ?? "",
        status: node.status ?? "",
        parentNodeId: node.parentNodeId ?? ""
      }))
    ),
    "Nodes"
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      (edges.data ?? []).map((edge: any) => ({
        relation: edge.relation,
        fromNodeId: edge.fromNodeId,
        toNodeId: edge.toNodeId,
        quantity: Number(edge.quantity ?? 0),
        unitOfMeasureCode: edge.unitOfMeasureCode ?? ""
      }))
    ),
    "Edges"
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      (checks.data ?? []).map((check: any) => ({
        ruleCode: check.ruleCode,
        severity: check.severity,
        expected: check.expected != null ? Number(check.expected) : "",
        actual: check.actual != null ? Number(check.actual) : "",
        delta: check.delta != null ? Number(check.delta) : "",
        message: check.message ?? ""
      }))
    ),
    "Checks"
  );

  const materials = await loadMrpTraceMaterials(db, {
    runId,
    companyId,
    nodes: (nodes.data ?? []) as any,
    edges: (edges.data ?? []) as any
  });

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      materials.map((row) => ({
        分类: row.category === "Make" ? "生产" : "采购",
        物料编码: row.itemReadableId ?? "",
        物料名称: row.itemName ?? "",
        类型: row.itemType ?? "",
        单位: row.unitOfMeasureCode ?? "",
        总需求: row.demandQuantity,
        生产明细: row.detail
          .filter((detail) => detail.type === "Job")
          .map(
            (detail) =>
              `${detail.readableId ?? detail.refId ?? ""} × ${detail.quantity}`
          )
          .join("；"),
        采购明细: row.detail
          .filter((detail) => detail.type === "PurchaseOrderLine")
          .map(
            (detail) =>
              `${detail.readableId ?? detail.refId ?? ""} × ${detail.quantity}`
          )
          .join("；"),
        库存占用: row.inventoryQuantity,
        合计:
          row.producedQuantity +
          row.purchasedQuantity +
          row.inventoryQuantity +
          row.otherQuantity,
        差额: row.delta,
        状态: row.status === "Balanced" ? "平衡" : "不平衡"
      }))
    ),
    "Materials"
  );

  const buffer = XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx"
  }) as Buffer;

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="mrp-trace-${runId}.xlsx"`
    }
  });
}
