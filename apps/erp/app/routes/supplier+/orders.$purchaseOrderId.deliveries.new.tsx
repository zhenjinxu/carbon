import { assertIsPost } from "@carbon/auth";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  data,
  Form,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation
} from "react-router";
import {
  createSupplierPortalDeliveryNote,
  getSupplierPortalPurchaseOrder,
  getSupplierPortalPurchaseOrderLines,
  getUnitNamesByCode,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { getDatabaseClient } from "~/services/database.server";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);
  const { purchaseOrderId } = params;

  if (!purchaseOrderId) {
    throw new Response("Purchase order not found", { status: 404 });
  }

  const purchaseOrder = await getSupplierPortalPurchaseOrder(client, {
    purchaseOrderId,
    companyId,
    supplierId
  });

  if (purchaseOrder.error) {
    throw new Response("Failed to load purchase order", { status: 500 });
  }

  if (!purchaseOrder.data?.id) {
    throw new Response("Purchase order not found", { status: 404 });
  }

  const lines = await getSupplierPortalPurchaseOrderLines(client, {
    purchaseOrderId: purchaseOrder.data.id,
    companyId
  });

  if (lines.error) {
    throw new Response("Failed to load purchase order lines", { status: 500 });
  }

  const deliverableLines = (lines.data ?? [])
    .map((line) => ({
      ...line,
      orderedQuantity: Number(line.purchaseQuantity ?? 0),
      shippedQuantity: Number(line.quantityShipped ?? 0),
      outstandingPurchaseQuantity: Math.max(
        Number(line.purchaseQuantity ?? 0) - Number(line.quantityShipped ?? 0),
        0
      )
    }))
    .filter(
      (line) =>
        !!line.id &&
        !!line.itemId &&
        line.orderedQuantity > 0 &&
        line.outstandingPurchaseQuantity > 0
    );

  const unitNames = await getUnitNamesByCode(
    client,
    companyId,
    deliverableLines.map((line) => line.purchaseUnitOfMeasureCode)
  );

  return {
    purchaseOrder: purchaseOrder.data,
    lines: deliverableLines,
    unitNames
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, supplierId, userId } =
    await requireSupplierAccount(request);
  const { purchaseOrderId } = params;

  if (!purchaseOrderId) {
    throw new Response("Purchase order not found", { status: 404 });
  }

  const formData = await request.formData();
  const selectedLines = Array.from(formData.entries())
    .filter(([key]) => key.startsWith("quantity:"))
    .map(([key, value]) => ({
      purchaseOrderLineId: key.slice("quantity:".length),
      quantity: Number(value)
    }))
    .filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
  const textField = (name: string) => String(formData.get(name) ?? "");
  const header = {
    externalDocumentId: textField("externalDocumentId"),
    contractNumber: textField("contractNumber"),
    receivingDepartment: textField("receivingDepartment"),
    receiverContactName: textField("receiverContactName"),
    receiverContactPhone: textField("receiverContactPhone"),
    senderContactName: textField("senderContactName"),
    senderContactPhone: textField("senderContactPhone")
  };

  try {
    const receipt = await createSupplierPortalDeliveryNote(
      getDatabaseClient(),
      {
        companyId,
        supplierId,
        userId,
        purchaseOrderId,
        selectedLines,
        header
      }
    );

    throw redirect(path.to.supplierPortalDelivery(receipt.id));
  } catch (error) {
    if (error instanceof Response) throw error;
    return data(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create delivery note"
      },
      { status: 400 }
    );
  }
}

function formatNumber(value: number | null | undefined) {
  return Number(value ?? 0).toLocaleString("zh-CN", {
    maximumFractionDigits: 4
  });
}

export default function SupplierPortalNewDeliveryRoute() {
  const { purchaseOrder, lines, unitNames } = useLoaderData<typeof loader>();
  const formatUnit = (code: string | null | undefined) =>
    code ? (unitNames[code] ?? code) : "EA";
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state !== "idle";

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <Button asChild variant="link" size="md">
            <Link to={path.to.supplierPortalOrder(purchaseOrder.id!)}>
              返回采购订单
            </Link>
          </Button>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-normal">
              创建送货单
            </h1>
            <Badge variant="blue">{purchaseOrder.purchaseOrderId}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            按采购订单行填写本次送货数量，默认值为订购数量减已送数量。
          </p>
        </div>
      </div>

      {actionData?.error ? (
        <Card className="border-destructive">
          <CardContent className="rounded-2xl text-sm text-destructive">
            {actionData.error}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>送货单行项目</CardTitle>
          <CardDescription>
            订购数量和已送数量不可编辑；本次送货数量可调整，但不能超过剩余可送数量。
          </CardDescription>
        </CardHeader>
        <CardContent className="rounded-2xl p-0">
          {lines.length === 0 ? (
            <div className="p-4 text-sm text-muted-foreground">
              当前采购订单没有可继续送货的行项目。
            </div>
          ) : (
            <Form method="post" className="flex flex-col">
              <div className="grid gap-4 border-b p-4 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>送货单号</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="externalDocumentId"
                    placeholder="供应商送货单号或外部参考"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>合同号</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="contractNumber"
                    placeholder="可选"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>收货部门</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="receivingDepartment"
                    placeholder="可选"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>收货联系人</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="receiverContactName"
                    placeholder="可选"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>收货电话</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="receiverContactPhone"
                    placeholder="可选"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>发货联系人</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="senderContactName"
                    placeholder="可选"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <span>发货电话</span>
                  <input
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    name="senderContactPhone"
                    placeholder="可选"
                  />
                </label>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="border-b bg-muted/60 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">零件</th>
                      <th className="px-4 py-3 font-medium">描述</th>
                      <th className="px-4 py-3 text-right font-medium">
                        订购数量
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        已送数量
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        本次送货数量
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr key={line.id} className="border-b last:border-b-0">
                        <td className="px-4 py-3 font-medium">
                          {line.itemReadableId || line.itemName || "-"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {line.description || line.itemDescription || "-"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatNumber(line.orderedQuantity)}{" "}
                          {formatUnit(line.purchaseUnitOfMeasureCode)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatNumber(line.shippedQuantity)}{" "}
                          {formatUnit(line.purchaseUnitOfMeasureCode)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <input
                            className="h-9 w-32 rounded-md border bg-background px-3 text-right text-sm tabular-nums"
                            type="number"
                            min="0"
                            max={line.outstandingPurchaseQuantity}
                            step="any"
                            name={`quantity:${line.id}`}
                            defaultValue={line.outstandingPurchaseQuantity}
                            aria-label={`本次送货数量 ${
                              line.itemReadableId || line.description || line.id
                            }`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end gap-2 border-t p-4">
                <Button asChild variant="secondary" size="md">
                  <Link to={path.to.supplierPortalOrder(purchaseOrder.id!)}>
                    取消
                  </Link>
                </Button>
                <Button type="submit" size="md" isDisabled={isSubmitting}>
                  创建送货单
                </Button>
              </div>
            </Form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
