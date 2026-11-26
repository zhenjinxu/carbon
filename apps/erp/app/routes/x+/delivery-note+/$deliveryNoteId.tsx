import { error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HStack,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from "@carbon/react";
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect, useLoaderData } from "react-router";
import { SupplierAvatar } from "~/components";
import { useDateFormatter } from "~/hooks";
import {
  createReceiptFromSupplierDeliveryNote,
  getReceiptLines,
  getSupplierDeliveryNote,
  ReceiptStatus,
  type receiptStatusType
} from "~/modules/inventory";
import { getDatabaseClient } from "~/services/database.server";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`送货单`,
  to: path.to.deliveryNotes
};

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "inventory"
  });
  const { deliveryNoteId } = params;
  if (!deliveryNoteId) throw new Error("Could not find deliveryNoteId");

  const [deliveryNote, lines] = await Promise.all([
    getSupplierDeliveryNote(client, { deliveryNoteId, companyId }),
    getReceiptLines(client, deliveryNoteId)
  ]);

  if (deliveryNote.error || !deliveryNote.data) {
    throw redirect(
      path.to.deliveryNotes,
      await flash(request, error(deliveryNote.error, "Delivery note not found"))
    );
  }

  const deliveryLines = lines.data ?? [];
  const itemIds = Array.from(
    new Set(
      deliveryLines
        .map((line) => line.itemId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const storageUnitIds = Array.from(
    new Set(
      deliveryLines
        .map((line) => line.storageUnitId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const unitCodes = Array.from(
    new Set(
      deliveryLines
        .map((line) => line.unitOfMeasure)
        .filter((id): id is string => Boolean(id))
    )
  );

  let location: { id: string; name: string } | null = null;
  if (deliveryNote.data.locationId) {
    const locationResult = await client
      .from("location")
      .select("id, name")
      .eq("companyId", companyId)
      .eq("id", deliveryNote.data.locationId)
      .maybeSingle();
    location = locationResult.data ?? null;
  }

  const itemsById: Record<
    string,
    {
      name: string | null;
      readableId: string | null;
      readableIdWithRevision: string | null;
    }
  > = {};
  if (itemIds.length > 0) {
    const itemResult = await client
      .from("item")
      .select("id, name, readableId, readableIdWithRevision")
      .eq("companyId", companyId)
      .in("id", itemIds);

    for (const item of itemResult.data ?? []) {
      itemsById[item.id] = {
        name: item.name,
        readableId: item.readableId,
        readableIdWithRevision: item.readableIdWithRevision
      };
    }
  }

  const storageUnitsById: Record<string, { name: string }> = {};
  if (storageUnitIds.length > 0) {
    const storageUnitResult = await client
      .from("storageUnit")
      .select("id, name")
      .eq("companyId", companyId)
      .in("id", storageUnitIds);

    for (const storageUnit of storageUnitResult.data ?? []) {
      storageUnitsById[storageUnit.id] = { name: storageUnit.name };
    }
  }

  const unitsByCode: Record<string, string> = {};
  if (unitCodes.length > 0) {
    const unitResult = await client
      .from("unitOfMeasure")
      .select("code, name")
      .eq("companyId", companyId)
      .in("code", unitCodes);

    for (const unit of unitResult.data ?? []) {
      if (unit.code && unit.name) unitsByCode[unit.code] = unit.name;
    }
  }

  return {
    deliveryNote: deliveryNote.data,
    lines: deliveryLines,
    location,
    itemsById,
    storageUnitsById,
    unitsByCode
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  const { companyId, userId } = await requirePermissions(request, {
    create: "inventory"
  });
  const { deliveryNoteId } = params;
  if (!deliveryNoteId) throw new Error("Could not find deliveryNoteId");

  try {
    const receipt = await createReceiptFromSupplierDeliveryNote(
      getDatabaseClient(),
      { deliveryNoteId, companyId, userId }
    );

    throw redirect(
      path.to.receiptDetails(receipt.id),
      await flash(request, success("Receipt created from delivery note"))
    );
  } catch (err) {
    if (err instanceof Response) throw err;
    return redirect(
      path.to.deliveryNote(deliveryNoteId),
      await flash(
        request,
        error(
          err instanceof Error ? err : null,
          err instanceof Error ? err.message : "Failed to create receipt"
        )
      )
    );
  }
}

export default function DeliveryNoteRoute() {
  const {
    deliveryNote,
    lines,
    location,
    itemsById,
    storageUnitsById,
    unitsByCode
  } = useLoaderData<typeof loader>();
  const { formatDate } = useDateFormatter();
  const customFields =
    deliveryNote.customFields && typeof deliveryNote.customFields === "object"
      ? (deliveryNote.customFields as Record<string, unknown>)
      : {};
  const generatedReceiptId = customFields.generatedReceiptId as
    | string
    | undefined;

  return (
    <VStack spacing={4} className="p-6">
      <HStack className="w-full justify-between">
        <VStack spacing={1}>
          <Link
            to={path.to.deliveryNotes}
            className="text-sm text-muted-foreground"
          >
            <Trans>返回送货单</Trans>
          </Link>
          <HStack>
            <h1 className="text-2xl font-semibold">{deliveryNote.receiptId}</h1>
            <ReceiptStatus
              status={deliveryNote.status as (typeof receiptStatusType)[number]}
            />
          </HStack>
          <div className="text-sm text-muted-foreground">
            <Trans>采购订单</Trans>: {deliveryNote.sourceDocumentReadableId}
          </div>
        </VStack>
        {generatedReceiptId ? (
          <Button asChild variant="secondary">
            <Link to={path.to.receiptDetails(generatedReceiptId)}>
              <Trans>查看已生成收据</Trans>
            </Link>
          </Button>
        ) : (
          <Form method="post">
            <Button
              type="submit"
              variant="primary"
              isDisabled={deliveryNote.status !== "Pending"}
            >
              <Trans>生成收据</Trans>
            </Button>
          </Form>
        )}
      </HStack>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <Trans>送货信息</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-sm">
            <div>
              <span className="text-muted-foreground">
                <Trans>供应商</Trans>
              </span>
              <div className="mt-1">
                {deliveryNote.supplierId ? (
                  <SupplierAvatar supplierId={deliveryNote.supplierId} />
                ) : (
                  "-"
                )}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">
                <Trans>收货地点</Trans>
              </span>
              <div className="mt-1">{location?.name ?? "-"}</div>
            </div>
            <div>
              <span className="text-muted-foreground">
                <Trans>创建时间</Trans>
              </span>
              <div className="mt-1">
                {deliveryNote.createdAt
                  ? formatDate(deliveryNote.createdAt)
                  : "-"}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">
                <Trans>供应商送货单号</Trans>
              </span>
              <div className="mt-1">
                {deliveryNote.externalDocumentId ?? "-"}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">
                <Trans>来源采购订单</Trans>
              </span>
              <div className="mt-1">
                {deliveryNote.sourceDocumentReadableId ?? "-"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <Trans>行项目</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>物料编码</Trans>
                </Th>
                <Th>
                  <Trans>名称</Trans>
                </Th>
                <Th>
                  <Trans>申报数量</Trans>
                </Th>
                <Th>
                  <Trans>单位</Trans>
                </Th>
                <Th>
                  <Trans>库位</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {lines.map((line) => {
                const item = line.itemId ? itemsById[line.itemId] : undefined;
                const itemReadableId =
                  line.itemReadableId ??
                  item?.readableIdWithRevision ??
                  item?.readableId ??
                  "-";
                const storageUnitName = line.storageUnitId
                  ? storageUnitsById[line.storageUnitId]?.name
                  : undefined;

                return (
                  <Tr key={line.id}>
                    <Td>{itemReadableId}</Td>
                    <Td>{line.description ?? item?.name ?? "-"}</Td>
                    <Td>{line.receivedQuantity}</Td>
                    <Td>
                      {line.unitOfMeasure
                        ? (unitsByCode[line.unitOfMeasure] ??
                          line.unitOfMeasure)
                        : "-"}
                    </Td>
                    <Td>{storageUnitName ?? "-"}</Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </CardContent>
      </Card>
    </VStack>
  );
}
