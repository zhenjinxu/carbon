import { assertIsPost } from "@carbon/auth";
import type { ActionFunctionArgs } from "react-router";
import { data, redirect } from "react-router";
import {
  notifySupplierPortalDeliveryNote,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { getDatabaseClient } from "~/services/database.server";
import { path } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, supplierId, userId } =
    await requireSupplierAccount(request);
  const { receiptId } = params;

  if (!receiptId) {
    throw new Response("Delivery note not found", { status: 404 });
  }

  try {
    await notifySupplierPortalDeliveryNote(getDatabaseClient(), {
      receiptId,
      companyId,
      supplierId,
      userId
    });

    throw redirect(path.to.supplierPortalDelivery(receiptId));
  } catch (error) {
    if (error instanceof Response) throw error;
    return data(
      {
        error:
          error instanceof Error ? error.message : "Failed to notify delivery"
      },
      { status: 400 }
    );
  }
}
