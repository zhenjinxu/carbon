import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { Form, Link, useLoaderData } from "react-router";
import {
  getSupplierPortalDeliveryNote,
  getSupplierPortalDeliveryNoteLines,
  getUnitNamesByCode,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);
  const { receiptId } = params;

  if (!receiptId) {
    throw new Response("Delivery note not found", { status: 404 });
  }

  const deliveryNote = await getSupplierPortalDeliveryNote(client, {
    receiptId,
    companyId,
    supplierId
  });

  if (deliveryNote.error) {
    throw new Response("Failed to load delivery note", { status: 500 });
  }

  if (!deliveryNote.data) {
    throw new Response("Delivery note not found", { status: 404 });
  }

  const lines = await getSupplierPortalDeliveryNoteLines(client, {
    receiptId: deliveryNote.data.id,
    companyId
  });

  if (lines.error) {
    throw new Response("Failed to load delivery note lines", { status: 500 });
  }

  const unitNames = await getUnitNamesByCode(
    client,
    companyId,
    (lines.data ?? []).map((line) => line.unitOfMeasure)
  );

  return {
    deliveryNote: deliveryNote.data,
    lines: lines.data ?? [],
    unitNames
  };
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value)
  );
}

function formatNumber(value: number | null | undefined) {
  return Number(value ?? 0).toLocaleString(undefined, {
    maximumFractionDigits: 4
  });
}

function fieldValue(value: string | null | undefined) {
  return value?.trim() ? value : "-";
}

export default function SupplierPortalDeliveryRoute() {
  const { deliveryNote, lines, unitNames } = useLoaderData<typeof loader>();

  const formatUnit = (code: string | null | undefined) =>
    code ? (unitNames[code] ?? code) : "-";

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <Button asChild variant="link" size="md">
            <Link to={path.to.supplierPortalDeliveries}>返回送货单</Link>
          </Button>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-normal">
              {deliveryNote.receiptId}
            </h1>
            <Badge variant="blue">{deliveryNote.status}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            采购订单：{deliveryNote.sourceDocumentReadableId}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary" size="md">
            <Link to={path.to.supplierPortalDeliveryPrint(deliveryNote.id!)}>
              打印送货单
            </Link>
          </Button>
          {deliveryNote.status === "Draft" ? (
            <Form
              method="post"
              action={path.to.supplierPortalDeliveryNotify(deliveryNote.id!)}
            >
              <Button type="submit" size="md">
                通知送货
              </Button>
            </Form>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>送货单信息</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 rounded-2xl sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              创建时间
            </div>
            <div className="text-sm">{formatDate(deliveryNote.createdAt)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              来源单据
            </div>
            <div className="text-sm">
              {deliveryNote.sourceDocumentReadableId}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              送货单号
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.externalDocumentId)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              合同号
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.contractNumber)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              收货部门
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.receivingDepartment)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              收货联系人
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.receiverContactName)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              收货电话
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.receiverContactPhone)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              状态
            </div>
            <div className="text-sm">{deliveryNote.status}</div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>发货信息</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 rounded-2xl sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              发货联系人
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.senderContactName)}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              发货电话
            </div>
            <div className="text-sm">
              {fieldValue(deliveryNote.senderContactPhone)}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>送货明细</CardTitle>
        </CardHeader>
        <CardContent className="gap-0 overflow-hidden rounded-2xl p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b bg-muted/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">物料</th>
                  <th className="px-4 py-3 font-medium">描述</th>
                  <th className="px-4 py-3 text-right font-medium">本次送货</th>
                  <th className="px-4 py-3 text-right font-medium">未收数量</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-b last:border-b-0">
                    <td className="px-4 py-3 font-medium">
                      {line.itemReadableId || line.itemId || "-"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {line.description || "-"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNumber(line.receivedQuantity)}{" "}
                      {formatUnit(line.unitOfMeasure)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNumber(line.outstandingQuantity)}{" "}
                      {formatUnit(line.unitOfMeasure)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
