import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "@carbon/react";
import { LuArrowLeft, LuClipboardList, LuImage } from "react-icons/lu";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import {
  getSupplierPortalPurchaseOrder,
  getSupplierPortalPurchaseOrderLines,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { getPrivateUrl, path } from "~/utils/path";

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

  const unitCodes = Array.from(
    new Set(
      (lines.data ?? [])
        .map((line) => line.purchaseUnitOfMeasureCode)
        .filter((code): code is string => Boolean(code))
    )
  );
  const unitNames: Record<string, string> = {};
  if (unitCodes.length > 0) {
    const units = await client
      .from("unitOfMeasure")
      .select("code, name")
      .eq("companyId", companyId)
      .in("code", unitCodes);
    for (const unit of units.data ?? []) {
      if (unit.code && unit.name) unitNames[unit.code] = unit.name;
    }
  }

  return {
    purchaseOrder: purchaseOrder.data,
    lines: lines.data ?? [],
    unitNames
  };
}

function formatDate(value: string | null | undefined) {
  if (!value) return "未设置";
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" }).format(
    new Date(value)
  );
}

function formatNumber(value: number | null | undefined) {
  return Number(value ?? 0).toLocaleString(undefined, {
    maximumFractionDigits: 4
  });
}

function formatMoney(
  value: number | null | undefined,
  currency?: string | null
) {
  const amount = Number(value ?? 0);
  try {
    return new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: currency || "USD"
    }).format(amount);
  } catch {
    return amount.toLocaleString();
  }
}

function getLineUnitPrice(line: {
  unitPrice?: number | null;
  supplierUnitPrice?: number | null;
}) {
  return Number(line.unitPrice ?? line.supplierUnitPrice ?? 0);
}

function getLineQuantity(line: { purchaseQuantity?: number | null }) {
  return Number(line.purchaseQuantity ?? 0);
}

function getLineTotal(line: {
  purchaseQuantity?: number | null;
  unitPrice?: number | null;
  supplierUnitPrice?: number | null;
  taxAmount?: number | null;
  supplierTaxAmount?: number | null;
  shippingCost?: number | null;
  supplierShippingCost?: number | null;
}) {
  return (
    getLineQuantity(line) * getLineUnitPrice(line) +
    Number(line.taxAmount ?? line.supplierTaxAmount ?? 0) +
    Number(line.shippingCost ?? line.supplierShippingCost ?? 0)
  );
}

function getOutstandingQuantity(line: {
  purchaseQuantity?: number | null;
  quantityReceived?: number | null;
  quantityShipped?: number | null;
}) {
  const ordered = Number(line.purchaseQuantity ?? 0);
  const received = Number(line.quantityReceived ?? 0);
  const shipped = Number(line.quantityShipped ?? 0);
  return Math.max(ordered - received - shipped, 0);
}

export default function SupplierPortalOrderDetailRoute() {
  const { purchaseOrder, lines, unitNames } = useLoaderData<typeof loader>();
  const subtotal = lines.reduce(
    (total, line) => total + getLineQuantity(line) * getLineUnitPrice(line),
    0
  );
  const tax = lines.reduce(
    (total, line) =>
      total + Number(line.taxAmount ?? line.supplierTaxAmount ?? 0),
    0
  );
  const shipping = lines.reduce(
    (total, line) =>
      total + Number(line.shippingCost ?? line.supplierShippingCost ?? 0),
    0
  );
  const computedTotal = subtotal + tax + shipping;
  const orderTotal = Number(purchaseOrder.orderTotal ?? computedTotal);

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <Button asChild variant="link" size="md" className="h-auto px-0">
            <Link to={path.to.supplierPortalOrders}>
              <LuArrowLeft className="mr-2 h-4 w-4" />
              返回采购订单
            </Link>
          </Button>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-normal">
              {purchaseOrder.purchaseOrderId}
            </h1>
            <Badge variant="blue">{purchaseOrder.status}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            供应商参考号：{purchaseOrder.supplierReference || "未设置"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="md">
            <Link to={path.to.supplierPortalNewDelivery(purchaseOrder.id!)}>
              <LuClipboardList className="mr-2 h-4 w-4" />
              创建送货单
            </Link>
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="text-lg">采购订单</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {purchaseOrder.purchaseOrderId} · {lines.length} 个行项目
              </p>
            </div>
            <div className="text-left md:text-right">
              <div className="text-2xl font-semibold">
                {formatMoney(orderTotal, purchaseOrder.currencyCode)}
              </div>
              <div className="text-xs text-muted-foreground">订单总额</div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 rounded-2xl border-t pt-4 sm:grid-cols-2 xl:grid-cols-4">
          <Info label="订单日期" value={formatDate(purchaseOrder.orderDate)} />
          <Info
            label="收货请求日期"
            value={formatDate(purchaseOrder.receiptRequestedDate)}
          />
          <Info
            label="收货承诺日期"
            value={formatDate(purchaseOrder.receiptPromisedDate)}
          />
          <Info label="货币" value={purchaseOrder.currencyCode || "未设置"} />
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <CardHeader>
            <CardTitle>行项目</CardTitle>
          </CardHeader>
          <CardContent className="gap-0 rounded-2xl p-0">
            {lines.length === 0 ? (
              <div className="p-6 text-sm text-muted-foreground">
                该采购订单暂无行项目。
              </div>
            ) : (
              <div className="divide-y">
                {lines.map((line) => {
                  const itemReadableId =
                    line.itemReadableId ||
                    line.itemName ||
                    line.description ||
                    "-";
                  const quantity = getLineQuantity(line);
                  const unitPrice = getLineUnitPrice(line);
                  const lineTotal = getLineTotal(line);
                  const outstanding = getOutstandingQuantity(line);

                  return (
                    <div
                      key={line.id ?? itemReadableId}
                      className="grid gap-4 p-4 md:grid-cols-[88px_minmax(0,1fr)_220px] md:items-start"
                    >
                      <div className="flex h-20 w-20 items-center justify-center rounded-lg bg-muted/60">
                        {line.thumbnailPath ? (
                          <img
                            alt={itemReadableId}
                            className="h-full w-full rounded-lg object-cover"
                            src={getPrivateUrl(line.thumbnailPath)}
                          />
                        ) : (
                          <LuImage className="h-9 w-9 text-muted-foreground" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-base font-semibold">
                            {itemReadableId}
                          </h2>
                          {line.purchaseOrderLineType ? (
                            <Badge variant="outline">
                              {line.purchaseOrderLineType}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {line.description || line.itemDescription || "无描述"}
                        </p>
                        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                          <Info
                            label="订购数量"
                            value={`${formatNumber(quantity)} ${
                              line.purchaseUnitOfMeasureCode
                                ? (unitNames[line.purchaseUnitOfMeasureCode] ??
                                  line.purchaseUnitOfMeasureCode)
                                : ""
                            }`}
                          />
                          <Info
                            label="已送货"
                            value={formatNumber(line.quantityShipped)}
                          />
                          <Info
                            label="已收货"
                            value={formatNumber(line.quantityReceived)}
                          />
                          <Info
                            label="未完成"
                            value={`${formatNumber(outstanding)} ${
                              line.purchaseUnitOfMeasureCode
                                ? (unitNames[line.purchaseUnitOfMeasureCode] ??
                                  line.purchaseUnitOfMeasureCode)
                                : ""
                            }`}
                          />
                          <Info
                            label="要求日期"
                            value={formatDate(line.requiredDate)}
                          />
                          <Info
                            label="承诺日期"
                            value={formatDate(line.promisedDate)}
                          />
                        </dl>
                      </div>

                      <div className="rounded-lg border bg-muted/20 p-3 text-sm">
                        <div className="flex justify-between gap-3">
                          <span className="text-muted-foreground">单价</span>
                          <span className="font-medium">
                            {formatMoney(unitPrice, purchaseOrder.currencyCode)}
                          </span>
                        </div>
                        <div className="mt-2 flex justify-between gap-3">
                          <span className="text-muted-foreground">税费</span>
                          <span>
                            {formatMoney(
                              line.taxAmount ?? line.supplierTaxAmount,
                              purchaseOrder.currencyCode
                            )}
                          </span>
                        </div>
                        <div className="mt-2 flex justify-between gap-3">
                          <span className="text-muted-foreground">运费</span>
                          <span>
                            {formatMoney(
                              line.shippingCost ?? line.supplierShippingCost,
                              purchaseOrder.currencyCode
                            )}
                          </span>
                        </div>
                        <div className="mt-3 flex justify-between gap-3 border-t pt-3 font-semibold">
                          <span>小计</span>
                          <span>
                            {formatMoney(lineTotal, purchaseOrder.currencyCode)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>订单摘要</CardTitle>
            </CardHeader>
            <CardContent className="rounded-2xl text-sm">
              <SummaryRow
                label="商品小计"
                value={formatMoney(subtotal, purchaseOrder.currencyCode)}
              />
              <SummaryRow
                label="税费"
                value={formatMoney(tax, purchaseOrder.currencyCode)}
              />
              <SummaryRow
                label="运费"
                value={formatMoney(shipping, purchaseOrder.currencyCode)}
              />
              <div className="mt-3 flex justify-between border-t pt-3 text-base font-semibold">
                <span>总额</span>
                <span>
                  {formatMoney(orderTotal, purchaseOrder.currencyCode)}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>供应商工作</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 rounded-2xl text-sm text-muted-foreground">
              <p>
                根据本采购订单选择本次实际送货的部分行和数量，提交后生成草稿送货单。
              </p>
              <Button asChild className="w-full">
                <Link to={path.to.supplierPortalNewDelivery(purchaseOrder.id!)}>
                  创建送货单
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm text-foreground">{value}</div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
