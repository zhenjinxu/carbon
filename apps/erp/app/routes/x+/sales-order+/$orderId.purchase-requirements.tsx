import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { createPurchaseRequirementFromSalesOrderLine } from "~/modules/purchasing";
import { getSalesOrderLines } from "~/modules/sales";
import { path } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    create: "purchasing",
    bypassRls: true
  });

  const { orderId } = params;
  if (!orderId) throw new Error("Could not find orderId");

  const lines = await getSalesOrderLines(client, orderId);
  if (lines.error) {
    throw redirect(
      path.to.salesOrderDetails(orderId),
      await flash(
        request,
        error(lines.error, "Failed to load sales order lines")
      )
    );
  }

  const purchaseLines = (lines.data ?? []).filter(
    (line) =>
      line.methodType === "Purchase to Order" &&
      line.itemId &&
      line.locationId &&
      Number(line.saleQuantity ?? 0) > 0
  );

  if (purchaseLines.length === 0) {
    throw redirect(
      path.to.salesOrderDetails(orderId),
      await flash(request, error(null, "No purchase-to-order lines found"))
    );
  }

  let created = 0;
  let existing = 0;
  const failures: string[] = [];

  for (const line of purchaseLines) {
    const lineId = line.id;
    if (!lineId) continue;

    const result = await createPurchaseRequirementFromSalesOrderLine(client, {
      companyId,
      userId,
      salesOrderId: orderId,
      salesOrderLineId: lineId,
      itemId: line.itemId!,
      locationId: line.locationId!,
      quantity: Number(line.saleQuantity ?? 0),
      unitOfMeasureCode: line.unitOfMeasureCode,
      requiredDate: line.promisedDate ?? null
    });

    if (result.error) {
      failures.push(line.itemReadableId ?? lineId);
      continue;
    }

    if (result.existed) existing += 1;
    else created += 1;
  }

  const message =
    failures.length > 0
      ? `已生成 ${created} 条，已存在 ${existing} 条，失败 ${failures.length} 条`
      : `已生成 ${created} 条，已存在 ${existing} 条`;

  throw redirect(
    path.to.salesOrderDetails(orderId),
    await flash(
      request,
      failures.length > 0 ? error(null, message) : success(message)
    )
  );
}
