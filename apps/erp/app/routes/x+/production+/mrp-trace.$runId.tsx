import { requirePermissions } from "@carbon/auth/auth.server";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Heading,
  HStack,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  VStack
} from "@carbon/react";
import { msg } from "@lingui/core/macro";
import { useMemo, useState } from "react";
import { LuCheck, LuX } from "react-icons/lu";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { getLinkToItemDetails } from "~/modules/items/ui/Item/ItemForm";
import {
  loadMrpTraceMaterials,
  type MrpTraceMaterialDetail,
  type MrpTraceMaterialRow
} from "~/modules/production/mrp-trace-materials.server";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`MRP 追溯`,
  to: path.to.mrpTrace
};

// Format timestamps on the server so the server and the client render exactly
// the same text (a locale/timezone dependent format causes React hydration
// errors #418/#423/#425).
type DemandContribution = {
  jobId: string | null;
  jobReadableId: string | null;
  level: number;
  quantity: number;
  jobQuantity: number;
  perUnit: number;
  isRoot: boolean;
};

function fmtNumber(value: number) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1000000) / 1000000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

type IterationDoc = {
  type: "Job" | "PO";
  id: string;
  readableId: string | null;
};

type IterationItem = {
  key: string;
  level: number;
  itemId: string | null;
  itemReadableId: string | null;
  itemType: string | null;
  quantity: number;
  jobQuantity: number;
  perUnit: number;
  isMake: boolean;
  parentJobId: string | null;
  parentJobReadableId: string | null;
  coverage: string[];
};

type IterationLevel = {
  level: number;
  lines: number;
  distinctItems: number;
  makeLines: number;
  buyLines: number;
  items: IterationItem[];
};

type MergeRow = {
  itemId: string;
  itemReadableId: string | null;
  itemName: string | null;
  demand: number;
  lines: number;
  docs: IterationDoc[];
  merged: boolean;
};

type IterationGroup = {
  key: string;
  itemId: string | null;
  itemReadableId: string | null;
  itemName: string | null;
  quantity: number;
  isMake: boolean;
  parentJobId: string | null;
  parentJobReadableId: string | null;
  coverage: string[];
  descendants: IterationItem[];
  makeCount: number;
  buyCount: number;
};

type IterationData = {
  levels: IterationLevel[];
  groups: IterationGroup[];
  production: MergeRow[];
  purchase: MergeRow[];
};

const TRACE_TIME_ZONE = "Asia/Shanghai";
function formatTraceTimestamp(isoString: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TRACE_TIME_ZONE
  }).format(new Date(isoString));
}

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
      .order("severity", { ascending: true })
  ]);

  const rootJob = run.data?.rootJobId
    ? await db
        .from("job")
        .select("jobId")
        .eq("id", run.data.rootJobId)
        .eq("companyId", companyId)
        .maybeSingle()
    : { data: null };

  // How each material's total demand was calculated: every demand line of
  // the run, with its parent job, BOM level and per-unit × job quantity.
  const nodeById = new Map<string, any>();
  for (const node of nodes.data ?? []) nodeById.set(node.id, node);

  const demandBreakdowns: Record<string, DemandContribution[]> = {};
  const pushContribution = (
    itemId: string,
    contribution: DemandContribution
  ) => {
    if (!demandBreakdowns[itemId]) demandBreakdowns[itemId] = [];
    demandBreakdowns[itemId].push(contribution);
  };

  for (const node of nodes.data ?? []) {
    if (node.nodeType !== "JobMaterial" || !node.itemId) continue;
    let parent = node.parentNodeId ? nodeById.get(node.parentNodeId) : null;
    while (parent && parent.nodeType !== "Job") {
      parent = parent.parentNodeId ? nodeById.get(parent.parentNodeId) : null;
    }
    const quantity = Number(node.quantity ?? 0);
    const jobQuantity = Number(parent?.quantity ?? 0);
    pushContribution(node.itemId, {
      jobId: parent?.refId ?? null,
      jobReadableId: parent?.refReadableId ?? null,
      level: Number(node.level ?? 0),
      quantity,
      jobQuantity,
      perUnit:
        jobQuantity > 0
          ? Math.round((quantity / jobQuantity) * 1000000) / 1000000
          : quantity,
      isRoot: false
    });
  }

  // The root job itself is the demand for the top-level manufactured item.
  const rootNode = (nodes.data ?? []).find(
    (node: any) => node.nodeType === "Job" && node.metadata?.root === true
  );
  if (rootNode?.itemId) {
    pushContribution(rootNode.itemId, {
      jobId: rootNode.refId ?? null,
      jobReadableId: rootNode.refReadableId ?? null,
      level: 0,
      quantity: Number(rootNode.quantity ?? 0),
      jobQuantity: Number(rootNode.quantity ?? 0),
      perUnit: 1,
      isRoot: true
    });
  }

  for (const contributions of Object.values(demandBreakdowns)) {
    contributions.sort((a, b) => a.level - b.level);
  }

  const materials =
    run.data && runId
      ? await loadMrpTraceMaterials(db, {
          runId,
          companyId,
          nodes: (nodes.data ?? []) as any,
          edges: (edges.data ?? []) as any
        })
      : [];

  // Build the iteration view: level-by-level BOM explosion, then the
  // consolidated production/purchase material lists.
  const edgeList = edges.data ?? [];
  const outgoing = new Map<string, any[]>();
  for (const edge of edgeList) {
    if (!outgoing.has(edge.fromNodeId)) outgoing.set(edge.fromNodeId, []);
    outgoing.get(edge.fromNodeId)!.push(edge);
  }

  const demandItemIds = new Set<string>();
  for (const node of nodes.data ?? []) {
    if (node.nodeType === "JobMaterial" && node.itemId)
      demandItemIds.add(node.itemId);
  }
  if (rootNode?.itemId) demandItemIds.add(rootNode.itemId);

  const itemInfo = new Map<
    string,
    { name: string | null; type: string | null }
  >();
  if (demandItemIds.size > 0) {
    const { data: itemRows } = await db
      .from("item")
      .select("id, name, type")
      .in("id", [...demandItemIds]);
    for (const item of itemRows ?? []) {
      itemInfo.set(item.id, {
        name: item.name ?? null,
        type: item.type ?? null
      });
    }
  }

  // Resolve documents referenced by allocations (existing jobs / PO lines).
  const allocationJobIds = new Set<string>();
  const allocationPoLineIds = new Set<string>();
  for (const node of nodes.data ?? []) {
    if (node.nodeType !== "Allocation") continue;
    const meta = (node.metadata ?? {}) as {
      sourceType?: string;
      sourceId?: string;
    };
    if (!meta.sourceId) continue;
    if (meta.sourceType === "Production Order")
      allocationJobIds.add(meta.sourceId);
    if (meta.sourceType === "Purchase Order")
      allocationPoLineIds.add(meta.sourceId);
  }

  const jobReadableById = new Map<string, string>();
  if (allocationJobIds.size > 0) {
    const { data } = await db
      .from("job")
      .select("id, jobId")
      .in("id", [...allocationJobIds]);
    for (const job of data ?? []) {
      if (job.jobId) jobReadableById.set(job.id, job.jobId);
    }
  }

  const poReadableByLineId = new Map<string, string>();
  if (allocationPoLineIds.size > 0) {
    const { data: lines } = await db
      .from("purchaseOrderLine")
      .select("id, purchaseOrderId")
      .in("id", [...allocationPoLineIds]);
    const poIds = [
      ...new Set((lines ?? []).map((line: any) => line.purchaseOrderId))
    ];
    const poReadableById = new Map<string, string>();
    if (poIds.length > 0) {
      const { data: orders } = await db
        .from("purchaseOrder")
        .select("id, purchaseOrderId")
        .in("id", poIds);
      for (const order of orders ?? []) {
        if (order.purchaseOrderId)
          poReadableById.set(order.id, order.purchaseOrderId);
      }
    }
    for (const line of lines ?? []) {
      const readable = poReadableById.get(line.purchaseOrderId);
      if (readable) poReadableByLineId.set(line.id, readable);
    }
  }

  const levels: IterationLevel[] = [];
  const levelMap = new Map<number, IterationLevel>();
  const iterationItemByNodeId = new Map<string, IterationItem>();
  const production = new Map<string, MergeRow>();
  const purchase = new Map<string, MergeRow>();
  const addDoc = (docs: IterationDoc[], doc: IterationDoc) => {
    if (!doc.id) return;
    if (
      !docs.some(
        (existing) => existing.type === doc.type && existing.id === doc.id
      )
    ) {
      docs.push(doc);
    }
  };
  const mergeRow = (
    map: Map<string, MergeRow>,
    node: any,
    isMake: boolean
  ): MergeRow => {
    const key = node.itemId ?? node.itemReadableId ?? node.id;
    let row = map.get(key);
    if (!row) {
      row = {
        itemId: node.itemId ?? key,
        itemReadableId: node.itemReadableId ?? null,
        itemName: node.itemId
          ? (itemInfo.get(node.itemId)?.name ?? null)
          : null,
        demand: 0,
        lines: 0,
        docs: [],
        merged: true
      };
      map.set(key, row);
    }
    row.demand += Number(node.quantity ?? 0);
    row.lines += 1;
    return row;
  };

  for (const node of nodes.data ?? []) {
    if (node.nodeType !== "JobMaterial") continue;
    let parent = node.parentNodeId ? nodeById.get(node.parentNodeId) : null;
    while (parent && parent.nodeType !== "Job") {
      parent = parent.parentNodeId ? nodeById.get(parent.parentNodeId) : null;
    }
    const isMake = Boolean(node.metadata?.isMake);
    const coverage: string[] = [];
    let hasChildJob = false;
    let hasSupply = false;
    let hasAllocation = false;
    // One merged row per material: demand and line count are accumulated once
    // for this demand line, while every covering document is attached to it.
    const demandRow = isMake
      ? mergeRow(production, node, true)
      : mergeRow(purchase, node, false);

    for (const edge of outgoing.get(node.id) ?? []) {
      const target = nodeById.get(edge.toNodeId);
      if (!target) continue;
      if (edge.relation === "ChildJob") {
        hasChildJob = true;
        coverage.push(`子工单 ${target.refReadableId ?? ""}`.trim());
        addDoc(demandRow.docs, {
          type: "Job",
          id: target.refId ?? "",
          readableId: target.refReadableId ?? null
        });
      } else if (edge.relation === "Supply") {
        hasSupply = true;
        coverage.push(`采购 ${target.refReadableId ?? ""}`.trim());
        addDoc(demandRow.docs, {
          type: "PO",
          id: target.refId ?? "",
          readableId: target.refReadableId ?? null
        });
      } else if (edge.relation === "Allocation") {
        hasAllocation = true;
        const meta = (target.metadata ?? {}) as {
          sourceType?: string;
          sourceId?: string;
        };
        if (meta.sourceType === "Inventory") {
          coverage.push("库存");
        } else if (meta.sourceType === "Purchase Order" && meta.sourceId) {
          coverage.push("在途采购");
          addDoc(demandRow.docs, {
            type: "PO",
            id: meta.sourceId,
            readableId: poReadableByLineId.get(meta.sourceId) ?? null
          });
        } else if (meta.sourceType === "Production Order" && meta.sourceId) {
          coverage.push("在制工单");
          addDoc(demandRow.docs, {
            type: "Job",
            id: meta.sourceId,
            readableId: jobReadableById.get(meta.sourceId) ?? null
          });
        }
      }
    }

    if (!hasChildJob && !hasSupply && !hasAllocation) coverage.push("—");

    const item: IterationItem = {
      key: `${node.id}`,
      level: Number(node.level ?? 0),
      itemId: node.itemId ?? null,
      itemReadableId: node.itemReadableId ?? null,
      itemType: node.itemId ? (itemInfo.get(node.itemId)?.type ?? null) : null,
      quantity: Number(node.quantity ?? 0),
      jobQuantity: Number(parent?.quantity ?? 0),
      perUnit:
        Number(parent?.quantity ?? 0) > 0
          ? Math.round(
              (Number(node.quantity ?? 0) / Number(parent.quantity)) * 1000000
            ) / 1000000
          : Number(node.quantity ?? 0),
      isMake,
      parentJobId: parent?.refId ?? null,
      parentJobReadableId: parent?.refReadableId ?? null,
      coverage
    };

    if (!levelMap.has(item.level)) {
      const level: IterationLevel = {
        level: item.level,
        lines: 0,
        distinctItems: 0,
        makeLines: 0,
        buyLines: 0,
        items: []
      };
      levelMap.set(item.level, level);
      levels.push(level);
    }
    const level = levelMap.get(item.level)!;
    level.items.push(item);
    iterationItemByNodeId.set(node.id, item);
  }

  // Group every demand line under its first-level (level 1) material, so the
  // page can show the iteration for each of the 11 first-layer BOM items.
  const findLevel1Ancestor = (node: any): any | null => {
    let current = node;
    let guard = 0;
    while (current && guard < 20) {
      guard += 1;
      if (current.nodeType === "JobMaterial" && Number(current.level) === 1) {
        return current;
      }
      let parent = current.parentNodeId
        ? nodeById.get(current.parentNodeId)
        : null;
      while (parent && parent.nodeType !== "JobMaterial") {
        parent = parent.parentNodeId ? nodeById.get(parent.parentNodeId) : null;
      }
      current = parent;
    }
    return null;
  };

  const groupsMap = new Map<string, IterationGroup>();
  for (const node of nodes.data ?? []) {
    if (node.nodeType !== "JobMaterial") continue;
    const item = iterationItemByNodeId.get(node.id);
    if (!item) continue;
    const level1 = findLevel1Ancestor(node);
    if (!level1) continue;
    const key = level1.id;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        key,
        itemId: level1.itemId ?? null,
        itemReadableId: level1.itemReadableId ?? null,
        itemName: level1.itemId
          ? (itemInfo.get(level1.itemId)?.name ?? null)
          : null,
        quantity: Number(level1.quantity ?? 0),
        isMake: Boolean(level1.metadata?.isMake),
        parentJobId: null,
        parentJobReadableId: null,
        coverage: [],
        descendants: [],
        makeCount: 0,
        buyCount: 0
      });
    }
    const group = groupsMap.get(key)!;
    if (node.id === key) {
      group.parentJobId = item.parentJobId;
      group.parentJobReadableId = item.parentJobReadableId;
      group.coverage = item.coverage;
    }
    group.descendants.push(item);
    if (item.isMake) group.makeCount += 1;
    else group.buyCount += 1;
  }

  const groups = [...groupsMap.values()].map((group) => ({
    ...group,
    descendants: group.descendants.sort(
      (a, b) =>
        a.level - b.level ||
        (a.itemReadableId ?? "").localeCompare(b.itemReadableId ?? "")
    )
  }));

  // The root job itself is the first iteration step.
  if (rootNode?.itemId) {
    const rootRow: MergeRow = {
      itemId: rootNode.itemId,
      itemReadableId: rootNode.itemReadableId ?? null,
      itemName: itemInfo.get(rootNode.itemId)?.name ?? null,
      demand: Number(rootNode.quantity ?? 0),
      lines: 1,
      docs: [
        {
          type: "Job",
          id: rootNode.refId ?? "",
          readableId: rootNode.refReadableId ?? null
        }
      ],
      merged: true
    };
    production.set(rootNode.itemId, rootRow);
    const rootLevel: IterationLevel = {
      level: 0,
      lines: 1,
      distinctItems: 1,
      makeLines: 1,
      buyLines: 0,
      items: [
        {
          key: rootNode.id,
          level: 0,
          itemId: rootNode.itemId,
          itemReadableId: rootNode.itemReadableId,
          itemType: itemInfo.get(rootNode.itemId)?.type ?? null,
          quantity: Number(rootNode.quantity ?? 0),
          jobQuantity: Number(rootNode.quantity ?? 0),
          perUnit: 1,
          isMake: true,
          parentJobId: null,
          parentJobReadableId: null,
          coverage: ["根工单"]
        }
      ]
    };
    levels.push(rootLevel);
    levelMap.set(0, rootLevel);
  }

  for (const level of levels) {
    level.items.sort((a, b) =>
      (a.itemReadableId ?? "").localeCompare(b.itemReadableId ?? "")
    );
    level.lines = level.items.length;
    level.distinctItems = new Set(
      level.items.map((item) => item.itemId ?? item.itemReadableId)
    ).size;
    level.makeLines = level.items.filter((item) => item.isMake).length;
    level.buyLines = level.lines - level.makeLines;
  }
  levels.sort((a, b) => a.level - b.level);

  const finalizeMerge = (map: Map<string, MergeRow>) =>
    [...map.values()]
      .map((row) => ({ ...row, merged: row.docs.length <= 1 }))
      .sort((a, b) =>
        (a.itemReadableId ?? "").localeCompare(b.itemReadableId ?? "")
      );

  const iteration: IterationData = {
    levels,
    groups,
    production: finalizeMerge(production),
    purchase: finalizeMerge(purchase)
  };

  return {
    run: run.data
      ? {
          ...run.data,
          createdAtLabel: formatTraceTimestamp(run.data.createdAt),
          rootJobReadableId: rootJob.data?.jobId ?? null
        }
      : null,
    nodes: nodes.data ?? [],
    edgeCount: (edges.data ?? []).length,
    checks: checks.data ?? [],
    materials,
    demandBreakdowns,
    iteration
  };
}

function severityBadge(severity: string) {
  if (severity === "Error") return <Badge variant="destructive">Error</Badge>;
  if (severity === "Warning") return <Badge variant="secondary">Warning</Badge>;
  return <Badge variant="outline">Pass</Badge>;
}

const NODE_TYPE_LABELS: Record<string, string> = {
  SalesOrderLine: "销售单行",
  Job: "生产工单",
  JobMaterial: "物料需求",
  Allocation: "占用",
  PurchaseOrderLine: "采购行",
  Inventory: "库存",
  StockTransfer: "移库"
};

export default function MrpTraceRunRoute() {
  const {
    run,
    nodes,
    edgeCount,
    checks,
    materials,
    demandBreakdowns,
    iteration
  } = useLoaderData<typeof loader>();
  const [tab, setTab] = useState("materials");

  if (!run) {
    return (
      <VStack spacing={4} className="p-6">
        <p className="text-sm text-muted-foreground">追溯记录不存在。</p>
        <Link to={path.to.mrpTrace} className="underline text-sm">
          返回列表
        </Link>
      </VStack>
    );
  }

  return (
    <VStack spacing={4} className="p-6 lg:p-8 w-full">
      <HStack className="w-full justify-between items-start">
        <VStack spacing={1}>
          <HStack className="items-center">
            <Heading size="h3">MRP 追溯</Heading>
            <Badge variant="outline">{run.status}</Badge>
          </HStack>
          <p className="text-sm text-muted-foreground">
            触发工单{" "}
            {run.rootJobId ? (
              <Link
                to={path.to.job(run.rootJobId)}
                className="underline underline-offset-2"
              >
                {run.rootJobReadableId ?? run.rootJobId}
              </Link>
            ) : (
              "-"
            )}{" "}
            · 节点 {run.nodeCount} · 连线 {edgeCount} · {run.createdAtLabel}
          </p>
        </VStack>
        <HStack>
          <Button asChild variant="secondary">
            <Link to={path.to.mrpTrace}>返回列表</Link>
          </Button>
          <Button asChild>
            <a href={path.to.mrpTraceRunExport(run.id)}>导出 Excel</a>
          </Button>
        </HStack>
      </HStack>

      <HStack>
        <Badge variant="outline">Pass {run.passCount}</Badge>
        <Badge variant="secondary">Warning {run.warningCount}</Badge>
        <Badge variant="destructive">Error {run.errorCount}</Badge>
      </HStack>

      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <TabsList className="w-fit">
          <TabsTrigger value="checks">校验结果</TabsTrigger>
          <TabsTrigger value="tree">追溯树</TabsTrigger>
          <TabsTrigger value="iteration">计算过程</TabsTrigger>
          <TabsTrigger value="materials">物料对应表</TabsTrigger>
        </TabsList>

        <TabsContent value="iteration" className="mt-4">
          <IterationTab
            iteration={iteration}
            onOpenMaterials={() => setTab("materials")}
          />
        </TabsContent>

        <TabsContent value="materials" className="mt-4">
          <MaterialsTable
            materials={materials}
            demandBreakdowns={demandBreakdowns}
          />
        </TabsContent>

        <TabsContent value="checks" className="mt-4">
          <Card>
            <div className="border-b border-border px-5 py-4">
              <Heading size="h4">校验结果</Heading>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">规则</th>
                    <th className="px-5 py-3 font-medium">结果</th>
                    <th className="px-5 py-3 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {checks.length === 0 ? (
                    <tr>
                      <td
                        className="px-5 py-6 text-muted-foreground"
                        colSpan={3}
                      >
                        本次运算没有校验记录
                      </td>
                    </tr>
                  ) : (
                    checks.map((check: any) => (
                      <tr
                        key={check.id}
                        className="border-b border-border/60 last:border-0"
                      >
                        <td className="px-5 py-3 font-mono text-xs">
                          {check.ruleCode}
                        </td>
                        <td className="px-5 py-3">
                          {severityBadge(check.severity)}
                        </td>
                        <td className="px-5 py-3">{check.message}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="tree" className="mt-4">
          <Card>
            <div className="border-b border-border px-5 py-4">
              <Heading size="h4">追溯树（需求 → 单据 → 占用 → 供给）</Heading>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">层级</th>
                    <th className="px-5 py-3 font-medium">类型</th>
                    <th className="px-5 py-3 font-medium">单据 / 物料</th>
                    <th className="px-5 py-3 font-medium">数量</th>
                    <th className="px-5 py-3 font-medium">单位</th>
                    <th className="px-5 py-3 font-medium">来源</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((node: any) => (
                    <tr
                      key={node.id}
                      className="border-b border-border/60 last:border-0"
                    >
                      <td className="px-5 py-3">
                        <span
                          className="inline-block"
                          style={{ paddingLeft: `${node.level * 20}px` }}
                        >
                          {node.level}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        {NODE_TYPE_LABELS[node.nodeType] ?? node.nodeType}
                      </td>
                      <td className="px-5 py-3">
                        {node.nodeType === "Job" && node.refId ? (
                          <Link
                            to={path.to.job(node.refId)}
                            className="underline underline-offset-2"
                          >
                            {node.refReadableId ?? node.refId}
                          </Link>
                        ) : (
                          (node.refReadableId ?? node.itemReadableId ?? "-")
                        )}
                      </td>
                      <td className="px-5 py-3">
                        {Number(node.quantity ?? 0)}
                      </td>
                      <td className="px-5 py-3">
                        {node.unitOfMeasureCode ?? "-"}
                      </td>
                      <td className="px-5 py-3 text-xs">
                        {node.metadata?.sourceType
                          ? `${node.metadata.sourceType}`
                          : node.metadata?.isMake
                            ? "Make"
                            : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </VStack>
  );
}

function KpiCard({
  label,
  value,
  tone
}: {
  label: string;
  value: string | number;
  tone?: "danger";
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div
          className={`mt-1 text-2xl font-semibold tabular-nums ${
            tone === "danger" ? "text-red-600" : ""
          }`}
        >
          {value}
        </div>
      </CardContent>
    </Card>
  );
}

function DetailText({ detail }: { detail: MrpTraceMaterialDetail }) {
  const isJob = detail.type === "Job";
  const label = detail.readableId ?? detail.refId ?? "-";
  const href = isJob
    ? detail.refId
      ? path.to.job(detail.refId)
      : null
    : detail.parentId
      ? path.to.purchaseOrder(detail.parentId)
      : null;
  const tag =
    detail.source === "root"
      ? "根工单 "
      : detail.source === "created"
        ? isJob
          ? "生产 "
          : "采购 "
        : isJob
          ? "在制 "
          : "在途 ";

  return (
    <span className="whitespace-nowrap">
      <span className="text-muted-foreground">{tag}</span>
      {href ? (
        <Link to={href} className="font-mono underline underline-offset-2">
          {label}
        </Link>
      ) : (
        <span className="font-mono">{label}</span>
      )}{" "}
      × {detail.quantity}
    </span>
  );
}

function DetailList({ details }: { details: MrpTraceMaterialDetail[] }) {
  if (details.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5">
      {details.map((detail, index) => (
        <span key={index} className="inline-flex items-baseline">
          {index > 0 ? (
            <span className="mr-1 text-muted-foreground">、</span>
          ) : null}
          <DetailText detail={detail} />
        </span>
      ))}
    </div>
  );
}

function BalanceStatus({ balanced }: { balanced: boolean }) {
  return balanced ? (
    <span
      className="inline-flex size-5 items-center justify-center rounded bg-emerald-100 text-emerald-600"
      title="平衡"
    >
      <LuCheck className="size-3.5" />
      <span className="sr-only">平衡</span>
    </span>
  ) : (
    <span
      className="inline-flex size-5 items-center justify-center rounded bg-red-100 text-red-600"
      title="不平衡"
    >
      <LuX className="size-3.5" />
      <span className="sr-only">不平衡</span>
    </span>
  );
}

function DocBadges({
  docs,
  type
}: {
  docs: IterationDoc[];
  type: "Job" | "PO";
}) {
  if (docs.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {docs.map((doc) =>
        doc.type === "Job" && doc.id ? (
          <Link
            key={`${doc.type}-${doc.id}`}
            to={path.to.job(doc.id)}
            className="inline-flex items-center rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-xs hover:bg-muted"
          >
            {doc.readableId ?? doc.id}
          </Link>
        ) : (
          <span
            key={`${doc.type}-${doc.id}`}
            className="inline-flex items-center rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-xs"
          >
            {doc.readableId ?? doc.id}
          </span>
        )
      )}
    </div>
  );
}

function IterationTab({
  iteration,
  onOpenMaterials
}: {
  iteration: IterationData;
  onOpenMaterials: () => void;
}) {
  const totalLines = iteration.levels.reduce(
    (sum, level) => sum + level.lines,
    0
  );
  const productionDemand = iteration.production.reduce(
    (sum, row) => sum + row.demand,
    0
  );
  const purchaseDemand = iteration.purchase.reduce(
    (sum, row) => sum + row.demand,
    0
  );
  const multiJobItems = iteration.production.filter(
    (row) => row.docs.length > 1
  ).length;
  const multiLineItems = iteration.purchase.filter(
    (row) => row.docs.length > 1
  ).length;

  return (
    <VStack spacing={4}>
      <Card>
        <div className="border-b border-border px-5 py-4">
          <Heading size="h4">① 第一层物料迭代过程</Heading>
          <p className="mt-1 text-xs text-muted-foreground">
            第一层 {iteration.groups.length} 个物料，逐项展开其 BOM 迭代计算，
            直到所有叶子物料。共 {totalLines} 条需求行 ·{" "}
            {iteration.levels.length} 层。
          </p>
        </div>
        <div className="divide-y divide-border">
          {iteration.groups.map((group, index) => {
            const downstream = group.descendants.filter(
              (item) => item.level > 1
            );
            return (
              <details key={group.key} open={index < 2} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 hover:bg-muted/20">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                      {index + 1}
                    </span>
                    <span className="font-mono text-sm">
                      {group.itemReadableId ?? "-"}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {group.itemName ?? ""}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <span className="text-muted-foreground">
                      需求 {fmtNumber(group.quantity)} · 下游{" "}
                      {downstream.length} 项
                    </span>
                    {group.isMake ? (
                      <Badge variant="outline">生产</Badge>
                    ) : (
                      <Badge variant="secondary">采购</Badge>
                    )}
                  </div>
                </summary>
                <div className="overflow-x-auto pb-2">
                  <table className="w-full text-sm">
                    <thead className="border-y border-border bg-muted/20 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-5 py-2 font-medium">层级</th>
                        <th className="px-3 py-2 font-medium">物料</th>
                        <th className="px-3 py-2 font-medium">父工单</th>
                        <th className="px-3 py-2 font-medium">计算过程</th>
                        <th className="px-3 py-2 font-medium">类型</th>
                        <th className="px-3 py-2 font-medium">处理 / 覆盖</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.descendants.map((item) => (
                        <tr
                          key={item.key}
                          className="border-b border-border/50 last:border-0"
                        >
                          <td className="px-5 py-2 text-xs tabular-nums">
                            {item.level}
                          </td>
                          <td className="px-3 py-2">
                            {item.itemId ? (
                              <Link
                                to={getLinkToItemDetails(
                                  (item.itemType as any) ?? "Part",
                                  item.itemId
                                )}
                                className="font-mono text-xs underline underline-offset-2"
                              >
                                {item.itemReadableId ?? item.itemId}
                              </Link>
                            ) : (
                              <span className="font-mono text-xs">
                                {item.itemReadableId ?? "-"}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {item.parentJobReadableId && item.parentJobId ? (
                              <Link
                                to={path.to.job(item.parentJobId)}
                                className="font-mono text-xs underline underline-offset-2"
                              >
                                {item.parentJobReadableId}
                              </Link>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                根
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                            {item.level <= 1
                              ? `第一层需求 ${fmtNumber(item.quantity)}`
                              : `${fmtNumber(item.perUnit)} × ${fmtNumber(
                                  item.jobQuantity
                                )} = ${fmtNumber(item.quantity)}`}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            {item.isMake ? (
                              <Badge variant="outline">生产</Badge>
                            ) : (
                              <Badge variant="secondary">采购</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {item.coverage.join("、")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-5 py-4">
          <div>
            <Heading size="h4">② 整理与合并（物料需求列表）</Heading>
            <p className="mt-1 text-xs text-muted-foreground">
              采购：相同物料合并到同一采购行；生产：按需求行生成/复用子工单，
              <span className="font-medium text-foreground">不跨父件合并</span>
              。合并后的完整数量与单据见“物料对应表”。
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onOpenMaterials}>
            打开物料对应表
          </Button>
        </div>
        <div className="grid gap-4 p-5 xl:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">
                生产物料（Make）· {iteration.production.length} 项
              </span>
              <span className="text-xs text-muted-foreground">
                需求合计 {fmtNumber(productionDemand)} · 多工单物料{" "}
                {multiJobItems}
              </span>
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">物料</th>
                    <th className="px-3 py-2 text-right font-medium">需求</th>
                    <th className="px-3 py-2 text-right font-medium">需求行</th>
                    <th className="px-3 py-2 font-medium">工单</th>
                    <th className="px-3 py-2 font-medium">合并</th>
                  </tr>
                </thead>
                <tbody>
                  {iteration.production.map((row) => (
                    <tr key={row.itemId} className="border-t border-border/50">
                      <td className="px-3 py-2 font-mono text-xs">
                        {row.itemReadableId ?? row.itemId}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {fmtNumber(row.demand)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.lines}
                      </td>
                      <td className="px-3 py-2">
                        <DocBadges docs={row.docs} type="Job" />
                      </td>
                      <td className="px-3 py-2">
                        {row.docs.length > 1 ? (
                          <Badge variant="destructive">
                            多张工单（未合并）
                          </Badge>
                        ) : row.docs.length === 1 ? (
                          <Badge variant="outline">单张工单</Badge>
                        ) : (
                          <Badge variant="secondary">库存/在途覆盖</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">
                采购物料（Buy）· {iteration.purchase.length} 项
              </span>
              <span className="text-xs text-muted-foreground">
                需求合计 {fmtNumber(purchaseDemand)} · 多行物料 {multiLineItems}
              </span>
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/30 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">物料</th>
                    <th className="px-3 py-2 text-right font-medium">需求</th>
                    <th className="px-3 py-2 text-right font-medium">需求行</th>
                    <th className="px-3 py-2 font-medium">采购行</th>
                    <th className="px-3 py-2 font-medium">合并</th>
                  </tr>
                </thead>
                <tbody>
                  {iteration.purchase.map((row) => (
                    <tr key={row.itemId} className="border-t border-border/50">
                      <td className="px-3 py-2 font-mono text-xs">
                        {row.itemReadableId ?? row.itemId}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {fmtNumber(row.demand)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.lines}
                      </td>
                      <td className="px-3 py-2">
                        <DocBadges docs={row.docs} type="PO" />
                      </td>
                      <td className="px-3 py-2">
                        {row.docs.length > 1 ? (
                          <Badge variant="destructive">多行（未合并）</Badge>
                        ) : row.docs.length === 1 ? (
                          <Badge variant="outline">已合并为 1 行</Badge>
                        ) : (
                          <Badge variant="secondary">库存覆盖</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Card>
    </VStack>
  );
}

function DemandCalc({
  row,
  contributions
}: {
  row: MrpTraceMaterialRow;
  contributions: DemandContribution[];
}) {
  const total = contributions.reduce((sum, item) => sum + item.quantity, 0);
  const matches = Math.abs(total - row.demandQuantity) <= 0.000001;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-[10px] font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          计算过程
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="border-b border-border px-4 py-3">
          <div className="text-sm font-medium">总需求计算过程</div>
          <div className="text-xs text-muted-foreground">
            {row.itemReadableId ?? "-"}
            {row.itemName ? ` · ${row.itemName}` : ""}
          </div>
        </div>
        <div className="max-h-72 space-y-2 overflow-y-auto px-4 py-3 text-sm">
          {contributions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              当前追溯快照中没有该物料的需求行明细。
            </p>
          ) : (
            contributions.map((item, index) => (
              <div
                key={index}
                className="flex items-start justify-between gap-3 border-b border-border/50 pb-2 last:border-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    {item.isRoot ? "根工单" : `层级 ${item.level}`}
                  </div>
                  {item.jobReadableId && item.jobId ? (
                    <Link
                      to={path.to.job(item.jobId)}
                      className="font-mono text-sm underline underline-offset-2"
                    >
                      {item.jobReadableId}
                    </Link>
                  ) : (
                    <span className="text-sm text-muted-foreground">—</span>
                  )}
                </div>
                <div className="whitespace-nowrap text-right text-xs tabular-nums">
                  {item.isRoot
                    ? `计划数量 ${fmtNumber(item.quantity)}`
                    : `${fmtNumber(item.perUnit)} × ${fmtNumber(
                        item.jobQuantity
                      )} = ${fmtNumber(item.quantity)}`}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs">
          <span className="text-muted-foreground">
            合计（{contributions.length} 条需求行）
          </span>
          <span
            className={`font-medium tabular-nums ${
              matches ? "" : "text-red-600"
            }`}
          >
            {fmtNumber(total)}
            {row.unitOfMeasureCode ? ` ${row.unitOfMeasureCode}` : ""}
            {matches ? " ✓" : " ≠ 总需求"}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MaterialsTable({
  materials,
  demandBreakdowns
}: {
  materials: MrpTraceMaterialRow[];
  demandBreakdowns: Record<string, DemandContribution[]>;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"All" | "Make" | "Buy">("All");
  const [status, setStatus] = useState<"All" | "Balanced" | "Unbalanced">(
    "All"
  );

  const makeRows = materials.filter((row) => row.category === "Make");
  const buyRows = materials.filter((row) => row.category === "Buy");
  const makeDemand = makeRows.reduce((sum, row) => sum + row.demandQuantity, 0);
  const buyDemand = buyRows.reduce((sum, row) => sum + row.demandQuantity, 0);
  const unbalanced = materials.filter(
    (row) => Math.abs(row.delta) > 0.000001
  ).length;

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return materials.filter((row) => {
      if (category !== "All" && row.category !== category) return false;
      const balanced = Math.abs(row.delta) <= 0.000001;
      if (status === "Balanced" && !balanced) return false;
      if (status === "Unbalanced" && balanced) return false;
      if (!keyword) return true;
      return (
        (row.itemReadableId ?? "").toLowerCase().includes(keyword) ||
        (row.itemName ?? "").toLowerCase().includes(keyword)
      );
    });
  }, [materials, search, category, status]);

  const visibleMake = filtered.filter((row) => row.category === "Make");
  const visibleBuy = filtered.filter((row) => row.category === "Buy");
  const visibleMakeDemand = visibleMake.reduce(
    (sum, row) => sum + row.demandQuantity,
    0
  );
  const visibleBuyDemand = visibleBuy.reduce(
    (sum, row) => sum + row.demandQuantity,
    0
  );

  const renderRow = (row: MrpTraceMaterialRow) => {
    const covered =
      row.producedQuantity +
      row.purchasedQuantity +
      row.inventoryQuantity +
      row.otherQuantity;
    const jobDetails = row.detail.filter((detail) => detail.type === "Job");
    const poDetails = row.detail.filter(
      (detail) => detail.type === "PurchaseOrderLine"
    );
    const inventoryQty = row.detail
      .filter((detail) => detail.type === "Inventory")
      .reduce((sum, detail) => sum + detail.quantity, 0);
    const balanced = Math.abs(row.delta) <= 0.000001;

    return (
      <tr
        key={row.itemId ?? row.itemReadableId}
        className="border-b border-border/60 last:border-0 hover:bg-muted/20"
      >
        <td className="px-4 py-3">
          {row.itemId ? (
            <Link
              to={getLinkToItemDetails(
                (row.itemType as any) ?? "Part",
                row.itemId
              )}
              className="font-medium underline underline-offset-2"
            >
              {row.itemReadableId ?? row.itemId}
            </Link>
          ) : (
            (row.itemReadableId ?? "-")
          )}
          {row.itemName ? (
            <div className="text-xs text-muted-foreground">{row.itemName}</div>
          ) : null}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
          {row.itemType ?? "-"}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
          {row.unitOfMeasureCode ?? "-"}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-right">
          <div className="flex flex-col items-end leading-tight tabular-nums">
            <span>{fmtNumber(row.demandQuantity)}</span>
            <DemandCalc
              row={row}
              contributions={(row.itemId && demandBreakdowns[row.itemId]) || []}
            />
          </div>
        </td>
        <td className="px-3 py-3">
          <DetailList details={jobDetails} />
        </td>
        <td className="px-3 py-3">
          <DetailList details={poDetails} />
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
          {inventoryQty > 0 ? fmtNumber(inventoryQty) : "—"}
        </td>
        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
          {fmtNumber(covered)}
        </td>
        <td
          className={`whitespace-nowrap px-3 py-3 text-right tabular-nums ${
            balanced ? "" : "text-red-600 font-medium"
          }`}
        >
          {fmtNumber(row.delta)}
        </td>
        <td className="px-3 py-3">
          <BalanceStatus balanced={balanced} />
        </td>
      </tr>
    );
  };

  const groupHeader = (
    label: string,
    count: number,
    demand: number,
    color: string
  ) => (
    <tr className="border-b border-border bg-muted/40">
      <td className="px-4 py-2.5" colSpan={3}>
        <span className="inline-flex items-center gap-2 font-medium">
          <span className={`size-2 rounded-full ${color}`} />
          {label}
          <span className="text-xs font-normal text-muted-foreground">
            {count} 个物料
          </span>
        </span>
      </td>
      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
        {fmtNumber(demand)}
      </td>
      <td className="px-3 py-2.5" colSpan={6} />
    </tr>
  );

  return (
    <VStack spacing={4}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="物料数" value={materials.length} />
        <KpiCard label="生产类需求合计" value={fmtNumber(makeDemand)} />
        <KpiCard label="采购类需求合计" value={fmtNumber(buyDemand)} />
        <KpiCard
          label="不平衡物料数"
          value={unbalanced}
          tone={unbalanced > 0 ? "danger" : undefined}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="搜索物料编码或名称"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-56"
            />
            {(
              [
                ["All", "全部"],
                ["Make", "生产"],
                ["Buy", "采购"]
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={category === value ? "primary" : "secondary"}
                onClick={() => setCategory(value)}
              >
                {label}
              </Button>
            ))}
            <span className="mx-1 h-5 w-px bg-border" />
            {(
              [
                ["All", "全部状态"],
                ["Balanced", "平衡"],
                ["Unbalanced", "不平衡"]
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={status === value ? "primary" : "secondary"}
                onClick={() => setStatus(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            显示 {filtered.length} / {materials.length} 个物料
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed min-w-[1180px] text-sm">
            <colgroup>
              <col className="w-[20%]" />
              <col className="w-[6%]" />
              <col className="w-[5%]" />
              <col className="w-[7%]" />
              <col className="w-[22%]" />
              <col className="w-[22%]" />
              <col className="w-[6%]" />
              <col className="w-[5%]" />
              <col className="w-[4%]" />
              <col className="w-[3%]" />
            </colgroup>
            <thead className="border-b border-border bg-muted/30 text-left text-xs text-muted-foreground">
              <tr>
                <th className="whitespace-nowrap px-4 py-3 font-medium">
                  物料
                </th>
                <th className="whitespace-nowrap px-3 py-3 font-medium">
                  类型
                </th>
                <th className="whitespace-nowrap px-3 py-3 font-medium">
                  单位
                </th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-medium">
                  总需求
                </th>
                <th className="whitespace-nowrap px-3 py-3 font-medium">
                  生产明细
                </th>
                <th className="whitespace-nowrap px-3 py-3 font-medium">
                  采购明细
                </th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-medium">
                  库存占用
                </th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-medium">
                  合计
                </th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-medium">
                  差额
                </th>
                <th className="whitespace-nowrap px-3 py-3 font-medium">
                  状态
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td
                    className="px-5 py-10 text-center text-muted-foreground"
                    colSpan={10}
                  >
                    {materials.length === 0
                      ? "本次运行没有物料对应表数据。"
                      : "没有符合筛选条件的物料。"}
                  </td>
                </tr>
              ) : (
                <>
                  {visibleMake.length > 0 ? (
                    <>
                      {groupHeader(
                        "生产（Make）小计",
                        visibleMake.length,
                        visibleMakeDemand,
                        "bg-emerald-500"
                      )}
                      {visibleMake.map(renderRow)}
                    </>
                  ) : null}
                  {visibleBuy.length > 0 ? (
                    <>
                      {groupHeader(
                        "采购（Buy）小计",
                        visibleBuy.length,
                        visibleBuyDemand,
                        "bg-amber-500"
                      )}
                      {visibleBuy.map(renderRow)}
                    </>
                  ) : null}
                </>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </VStack>
  );
}
