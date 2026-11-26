import { assertIsPost, error, notFound, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import {
  createPurchaseRequirementFromSalesOrderLine,
  getPurchaseRequirementForSalesOrderLine
} from "~/modules/purchasing";
import { getSalesOrderLine } from "~/modules/sales";
import { path } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    create: "purchasing",
    bypassRls: true
  });

  const { orderId, lineId } = params;
  if (!orderId) throw notFound("orderId not found");
  if (!lineId) throw notFound("lineId not found");

  const line = await getSalesOrderLine(client, lineId);
  if (line.error || !line.data) {
    throw redirect(
      path.to.salesOrderDetails(orderId),
      await flash(request, error(line.error, "Failed to load sales order line"))
    );
  }

  if (line.data.methodType !== "Purchase to Order") {
    throw redirect(
      path.to.salesOrderLine(orderId, lineId),
      await flash(
        request,
        error(null, "This line is not a Purchase to Order line")
      )
    );
  }

  const quantity = Number(line.data.saleQuantity ?? 0);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw redirect(
      path.to.salesOrderLine(orderId, lineId),
      await flash(request, error(null, "Sales order line quantity is invalid"))
    );
  }

  const result = await createPurchaseRequirementFromSalesOrderLine(client, {
    companyId,
    userId,
    salesOrderId: orderId,
    salesOrderLineId: lineId,
    itemId: line.data.itemId!,
    locationId: line.data.locationId!,
    quantity,
    unitOfMeasureCode: line.data.unitOfMeasureCode,
    requiredDate: line.data.promisedDate ?? null
  });

  if (result.error) {
    throw redirect(
      path.to.salesOrderLine(orderId, lineId),
      await flash(
        request,
        error(result.error, "Failed to create purchase requirement")
      )
    );
  }

  const existing = await getPurchaseRequirementForSalesOrderLine(
    client,
    companyId,
    lineId
  );

  throw redirect(
    path.to.salesOrderLine(orderId, lineId),
    await flash(
      request,
      success(
        existing.data?.requirementId
          ? `采购需求 ${existing.data.requirementId} 已创建`
          : "采购需求已创建"
      )
    )
  );
}
