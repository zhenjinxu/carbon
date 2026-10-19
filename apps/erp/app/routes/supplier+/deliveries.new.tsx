import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import {
  getSupplierPortalPurchaseOrders,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);

  const purchaseOrders = await getSupplierPortalPurchaseOrders(client, {
    companyId,
    supplierId
  });

  if (purchaseOrders.error) {
    throw new Response("Failed to load purchase orders", { status: 500 });
  }

  return {
    purchaseOrders: purchaseOrders.data ?? []
  };
}

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value)
  );
}

export default function SupplierPortalNewDeliveryFromOrdersRoute() {
  const { purchaseOrders } = useLoaderData<typeof loader>();

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <Button asChild variant="link" size="md">
            <Link to={path.to.supplierPortalDeliveries}>返回送货单</Link>
          </Button>
          <h1 className="mt-2 text-xl font-semibold tracking-normal">
            创建送货单
          </h1>
          <p className="text-sm text-muted-foreground">
            选择一张采购订单后，再填写本次送货的部分行和数量。
          </p>
        </div>
      </div>

      {purchaseOrders.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无可送货采购订单</CardTitle>
            <CardDescription>采购员下达采购单后会显示在这里。</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-3">
          {purchaseOrders.map((purchaseOrder) => (
            <Link
              key={purchaseOrder.id}
              to={path.to.supplierPortalNewDelivery(purchaseOrder.id!)}
            >
              <Card className="transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-lg">
                <CardContent className="gap-4 rounded-2xl">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">
                          {purchaseOrder.purchaseOrderId}
                        </h2>
                        <Badge variant="blue">{purchaseOrder.status}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {purchaseOrder.name || purchaseOrder.description || "-"}
                      </p>
                    </div>
                    <div className="text-left md:text-right">
                      <div className="text-sm font-medium">
                        {formatDate(purchaseOrder.orderDate)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        采购日期
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
