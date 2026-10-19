import {
  Badge,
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
    purchaseOrders: purchaseOrders.data ?? [],
    count: purchaseOrders.count ?? purchaseOrders.data?.length ?? 0
  };
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" }).format(
    new Date(value)
  );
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

export default function SupplierPortalOrdersRoute() {
  const { purchaseOrders, count } = useLoaderData<typeof loader>();

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-normal">
          Purchase Orders
        </h1>
        <p className="text-sm text-muted-foreground">
          {count} order{count === 1 ? "" : "s"} available for fulfillment
        </p>
      </div>

      {purchaseOrders.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No purchase orders</CardTitle>
            <CardDescription>
              Released purchase orders will appear here when they are ready.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-3">
          {purchaseOrders.map((order) => (
            <Link key={order.id} to={path.to.supplierPortalOrder(order.id!)}>
              <Card className="transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-lg">
                <CardContent className="gap-4 rounded-2xl">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">
                          {order.purchaseOrderId}
                        </h2>
                        <Badge variant="blue">{order.status}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Supplier ref: {order.supplierReference || "Not set"}
                      </p>
                    </div>
                    <div className="text-left md:text-right">
                      <div className="text-base font-semibold">
                        {formatMoney(order.orderTotal, order.currencyCode)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Order total
                      </div>
                    </div>
                  </div>

                  <dl className="grid gap-3 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Order date
                      </dt>
                      <dd>{formatDate(order.orderDate)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Requested
                      </dt>
                      <dd>{formatDate(order.receiptRequestedDate)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Promised
                      </dt>
                      <dd>{formatDate(order.receiptPromisedDate)}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
