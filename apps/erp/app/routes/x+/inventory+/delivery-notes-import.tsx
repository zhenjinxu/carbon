import { success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  VStack
} from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  data,
  Form,
  redirect,
  useActionData,
  useNavigation
} from "react-router";
import * as XLSX from "xlsx";
import {
  type DeliveryNoteHeader,
  type DeliveryNoteImportRow,
  parseDeliveryNoteSheet
} from "~/modules/purchasing/delivery-note-import";
import { createSupplierPortalDeliveryNote } from "~/modules/purchasing/supplier-portal.server";
import { getDatabaseClient } from "~/services/database.server";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  await requirePermissions(request, { view: "inventory" });
  return null;
}

export async function action({ request }: ActionFunctionArgs) {
  const { client, companyId, userId } = await requirePermissions(request, {
    create: "inventory"
  });

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return data({ error: "请选择要导入的 Excel 文件" }, { status: 400 });
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  } catch {
    return data({ error: "无法读取 Excel，请使用模板文件" }, { status: 400 });
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) {
    return data({ error: "Excel 中没有工作表" }, { status: 400 });
  }

  const parsed = parseDeliveryNoteSheet(sheet);
  if (parsed.length === 0) {
    return data({ error: "Excel 中没有数据行" }, { status: 400 });
  }

  const rows: DeliveryNoteImportRow[] = [];
  const rowErrors: string[] = [];

  for (const row of parsed) {
    if (!row.purchaseOrderId && !row.itemReadableId && !row.quantity) continue;
    if (!row.purchaseOrderId) {
      rowErrors.push(`第 ${row.row} 行：采购订单号为空`);
      continue;
    }
    if (!row.itemReadableId) {
      rowErrors.push(`第 ${row.row} 行：物料编码为空`);
      continue;
    }
    if (!Number.isFinite(row.quantity) || row.quantity <= 0) {
      rowErrors.push(`第 ${row.row} 行：申报数量必须大于 0`);
      continue;
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    return data(
      { error: rowErrors[0] ?? "没有可导入的数据行" },
      { status: 400 }
    );
  }

  // 一次性解析采购订单、物料、单位、库位、运输方式
  const poNumbers = [...new Set(rows.map((row) => row.purchaseOrderId))];
  const itemCodes = [...new Set(rows.map((row) => row.itemReadableId))];
  const storageUnitNames = [
    ...new Set(rows.map((row) => row.storageUnitName).filter(Boolean))
  ];
  const shippingMethodNames = [
    ...new Set(rows.map((row) => row.header.shippingMethod).filter(Boolean))
  ];

  const [purchaseOrders, items] = await Promise.all([
    client
      .from("purchaseOrders")
      .select("id, purchaseOrderId, supplierId, status, locationId")
      .eq("companyId", companyId)
      .in("purchaseOrderId", poNumbers),
    client
      .from("item")
      .select("id, readableId, readableIdWithRevision")
      .eq("companyId", companyId)
      .in("readableId", itemCodes)
  ]);

  const unitsResult = await client
    .from("unitOfMeasure")
    .select("code, name")
    .eq("companyId", companyId);

  let storageUnitsData: Array<{ id: string | null; name: string | null }> = [];
  if (storageUnitNames.length > 0) {
    const result = await client
      .from("storageUnit")
      .select("id, name")
      .eq("companyId", companyId)
      .in("name", storageUnitNames);
    storageUnitsData = result.data ?? [];
  }

  let shippingMethodsData: Array<{ id: string | null; name: string | null }> =
    [];
  if (shippingMethodNames.length > 0) {
    const result = await client
      .from("shippingMethod")
      .select("id, name")
      .eq("companyId", companyId)
      .in("name", shippingMethodNames);
    shippingMethodsData = result.data ?? [];
  }

  if (purchaseOrders.error) {
    return data(
      { error: `查询采购订单失败：${purchaseOrders.error.message}` },
      { status: 400 }
    );
  }
  if (items.error) {
    return data(
      { error: `查询物料失败：${items.error.message}` },
      { status: 400 }
    );
  }

  const poByNumber = new Map(
    (purchaseOrders.data ?? []).map((po) => [po.purchaseOrderId, po])
  );
  const itemByCode = new Map(
    (items.data ?? []).map((item) => [item.readableId, item])
  );

  // 单位：名称优先，其次编码（大小写不敏感）
  const unitCodeByText = new Map<string, string>();
  for (const unit of unitsResult.data ?? []) {
    if (unit.code) unitCodeByText.set(unit.code.toLowerCase(), unit.code);
    if (
      unit.name &&
      unit.code &&
      !unitCodeByText.has(unit.name.toLowerCase())
    ) {
      unitCodeByText.set(unit.name.toLowerCase(), unit.code);
    }
  }
  const storageUnitIdByName = new Map<string, string>();
  for (const unit of storageUnitsData) {
    if (unit.id && unit.name) storageUnitIdByName.set(unit.name, unit.id);
  }
  const shippingMethodIdByName = new Map<string, string>();
  for (const method of shippingMethodsData) {
    if (method.id && method.name)
      shippingMethodIdByName.set(method.name, method.id);
  }

  for (const row of rows) {
    if (!poByNumber.has(row.purchaseOrderId)) {
      rowErrors.push(`第 ${row.row} 行：找不到采购订单 ${row.purchaseOrderId}`);
    }
    if (!itemByCode.has(row.itemReadableId)) {
      rowErrors.push(`第 ${row.row} 行：找不到物料 ${row.itemReadableId}`);
    }
  }

  const poIds = [...poByNumber.values()]
    .map((po) => po.id)
    .filter((id): id is string => Boolean(id));
  const polines =
    poIds.length > 0
      ? await client
          .from("purchaseOrderLine")
          .select(
            "id, purchaseOrderId, itemId, purchaseQuantity, quantityShipped, conversionFactor"
          )
          .in("purchaseOrderId", poIds)
      : { data: [], error: null };

  if (polines.error) {
    return data(
      { error: `查询采购订单行失败：${polines.error.message}` },
      { status: 400 }
    );
  }

  const linesByPo = new Map<string, any[]>();
  for (const line of polines.data ?? []) {
    if (!linesByPo.has(line.purchaseOrderId)) {
      linesByPo.set(line.purchaseOrderId, []);
    }
    linesByPo.get(line.purchaseOrderId)!.push(line);
  }

  // 同一（供应商送货单号 + 采购订单）合并为一张送货单
  const groups = new Map<
    string,
    {
      purchaseOrderId: string;
      header: DeliveryNoteHeader;
      rows: DeliveryNoteImportRow[];
    }
  >();
  for (const row of rows) {
    const externalDocumentId = row.header.externalDocumentId;
    const key = `${externalDocumentId || "__auto__"}::${row.purchaseOrderId}`;
    if (!groups.has(key)) {
      groups.set(key, {
        purchaseOrderId: row.purchaseOrderId,
        header: row.header,
        rows: []
      });
    }
    groups.get(key)!.rows.push(row);
  }

  if (rowErrors.length > 0) {
    return data(
      { error: `未导入：\n${rowErrors.slice(0, 20).join("\n")}` },
      { status: 400 }
    );
  }

  const db = getDatabaseClient();
  let created = 0;

  try {
    for (const group of groups.values()) {
      const po = poByNumber.get(group.purchaseOrderId)!;
      const supplierId = po.supplierId;
      if (!supplierId) {
        rowErrors.push(
          `采购订单 ${po.purchaseOrderId} 没有供应商，无法创建送货单`
        );
        continue;
      }

      const poLines = linesByPo.get(po.id!) ?? [];
      const selectedLines: Array<{
        purchaseOrderLineId: string;
        quantity: number;
        unitOfMeasure: string | null;
        storageUnitId: string | null;
      }> = [];

      for (const row of group.rows) {
        const item = itemByCode.get(row.itemReadableId)!;
        const line = poLines.find((candidate) => candidate.itemId === item.id);
        if (!line || !line.id) {
          rowErrors.push(
            `第 ${row.row} 行：采购订单 ${po.purchaseOrderId} 中没有物料 ${row.itemReadableId}`
          );
          continue;
        }

        const outstanding = Number(
          (line.purchaseQuantity ?? 0) - (line.quantityShipped ?? 0)
        );
        if (row.quantity > outstanding + 0.000001) {
          rowErrors.push(
            `第 ${row.row} 行：申报数量 ${row.quantity} 超过未送数量 ${outstanding}`
          );
          continue;
        }

        selectedLines.push({
          purchaseOrderLineId: line.id,
          quantity: row.quantity,
          unitOfMeasure: row.unitText
            ? (unitCodeByText.get(row.unitText.toLowerCase()) ?? null)
            : null,
          storageUnitId: row.storageUnitName
            ? (storageUnitIdByName.get(row.storageUnitName) ?? null)
            : null
        });
      }

      if (selectedLines.length !== group.rows.length) continue;

      const header = group.header;
      await createSupplierPortalDeliveryNote(db, {
        companyId,
        supplierId,
        userId,
        purchaseOrderId: po.id!,
        selectedLines,
        header: {
          externalDocumentId: header.externalDocumentId || null,
          contractNumber: header.contractNumber || null,
          receivingDepartment: header.receivingDepartment || null,
          receiverContactName: header.receiverContactName || null,
          receiverContactPhone: header.receiverContactPhone || null,
          senderContactName: header.senderContactName || null,
          senderContactPhone: header.senderContactPhone || null,
          shippingMethodId: header.shippingMethod
            ? (shippingMethodIdByName.get(header.shippingMethod) ?? null)
            : null
        },
        customFields: {
          ...(header.deliveryDate ? { deliveryDate: header.deliveryDate } : {}),
          ...(header.remark ? { remark: header.remark } : {})
        }
      });
      created += 1;
    }
  } catch (err) {
    return data(
      {
        error: err instanceof Error ? err.message : "创建送货单失败，请检查数据"
      },
      { status: 400 }
    );
  }

  if (rowErrors.length > 0) {
    return data(
      {
        error: `未导入：\n${rowErrors.slice(0, 20).join("\n")}`
      },
      { status: 400 }
    );
  }

  throw redirect(
    path.to.deliveryNotes,
    await flash(request, success(`已导入 ${created} 张送货单`))
  );
}

export default function DeliveryNotesImportRoute() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state !== "idle";

  return (
    <VStack spacing={4} className="p-6">
      <Card>
        <CardHeader>
          <CardTitle>导入送货单</CardTitle>
          <CardDescription>
            支持新版表单模板（表头 + 明细 + 单位下拉）与旧版平铺模板。
            同一供应商送货单号与采购订单的多行会合并为一张送货单。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <a href={path.to.deliveryNoteTemplate}>下载 Excel 模板</a>
            </Button>
          </div>

          <Form
            method="post"
            encType="multipart/form-data"
            className="flex flex-col gap-3"
          >
            <input
              type="file"
              name="file"
              accept=".xlsx,.xls"
              required
              className="block w-full max-w-md rounded-md border bg-background p-2 text-sm"
            />
            <div>
              <Button type="submit" isDisabled={isSubmitting}>
                {isSubmitting ? "导入中..." : "导入"}
              </Button>
            </div>
          </Form>

          {actionData?.error ? (
            <pre className="whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {actionData.error}
            </pre>
          ) : null}
        </CardContent>
      </Card>
    </VStack>
  );
}
