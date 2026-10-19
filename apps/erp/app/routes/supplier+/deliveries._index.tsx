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
  getSupplierPortalDeliveryNoteLineCounts,
  getSupplierPortalDeliveryNotes,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);

  const deliveryNotes = await getSupplierPortalDeliveryNotes(client, {
    companyId,
    supplierId
  });

  if (deliveryNotes.error) {
    throw new Response("Failed to load delivery notes", { status: 500 });
  }

  const receiptIds = (deliveryNotes.data ?? [])
    .map((deliveryNote) => deliveryNote.id)
    .filter((id): id is string => !!id);
  const deliveryNoteLines = await getSupplierPortalDeliveryNoteLineCounts(
    client,
    {
      receiptIds,
      companyId
    }
  );

  if (deliveryNoteLines.error) {
    throw new Response("Failed to load delivery note lines", { status: 500 });
  }

  const lineCountByReceiptId = (deliveryNoteLines.data ?? []).reduce<
    Record<string, number>
  >((acc, line) => {
    if (line.receiptId) {
      acc[line.receiptId] = (acc[line.receiptId] ?? 0) + 1;
    }
    return acc;
  }, {});

  return {
    deliveryNotes: deliveryNotes.data ?? [],
    lineCountByReceiptId,
    count: deliveryNotes.count ?? deliveryNotes.data?.length ?? 0
  };
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value)
  );
}

export default function SupplierPortalDeliveriesRoute() {
  const { deliveryNotes, lineCountByReceiptId, count } =
    useLoaderData<typeof loader>();

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-normal">送货单</h1>
          <p className="text-sm text-muted-foreground">
            {count} delivery note{count === 1 ? "" : "s"} created from your
            purchase orders
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="md">
            <Link to={path.to.supplierPortalNewDeliveryFromOrders}>
              创建送货单
            </Link>
          </Button>
          <Button type="button" variant="secondary" size="md" isDisabled>
            导入Excel
          </Button>
          <Button type="button" variant="secondary" size="md" isDisabled>
            通知送货
          </Button>
        </div>
      </div>

      {deliveryNotes.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>暂无送货单</CardTitle>
            <CardDescription>
              从采购订单创建的送货单会显示在这里。
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-3">
          {deliveryNotes.map((deliveryNote) => (
            <Link
              key={deliveryNote.id}
              to={path.to.supplierPortalDelivery(deliveryNote.id!)}
            >
              <Card className="transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-lg">
                <CardContent className="gap-4 rounded-2xl">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">
                          {deliveryNote.receiptId}
                        </h2>
                        <Badge variant="blue">{deliveryNote.status}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        采购订单： {deliveryNote.sourceDocumentReadableId}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {lineCountByReceiptId[deliveryNote.id ?? ""] ?? 0} line
                        {(lineCountByReceiptId[deliveryNote.id ?? ""] ?? 0) ===
                        1
                          ? ""
                          : "s"}
                      </p>
                    </div>
                    <div className="text-left md:text-right">
                      <div className="text-sm font-medium">
                        {formatDate(deliveryNote.createdAt)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        创建时间
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end text-sm font-medium">
                    查看送货单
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
