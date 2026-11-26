import { requirePermissions } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { getCurrencyByCode } from "~/modules/accounting";
import {
  insertSupplierInteraction,
  isPurchaseOrderLocked
} from "~/modules/purchasing";
import { requireUnlockedBulk } from "~/utils/lockedGuard.server";

export async function action({ request }: ActionFunctionArgs) {
  const { client, companyId, companyGroupId, userId } =
    await requirePermissions(request, {
      update: "purchasing"
    });

  const formData = await request.formData();
  const ids = formData.getAll("ids");
  const field = formData.get("field");
  const value = formData.get("value");

  if (typeof field !== "string") {
    return { error: { message: "Invalid form data" }, data: null };
  }

  if (field === "delete") {
    return await client
      .from("purchaseOrder")
      .delete()
      .in("id", ids as string[]);
  }

  // Check if any of the POs are locked except for deliveryDate
  if (field !== "deliveryDate") {
    const purchaseOrders = await client
      .from("purchaseOrder")
      .select("status")
      .in("id", ids as string[]);
    const lockedError = requireUnlockedBulk({
      statuses: (purchaseOrders.data ?? []).map((d) => d.status),
      checkFn: isPurchaseOrderLocked,
      message: "Cannot modify a confirmed purchase order."
    });
    if (lockedError) {
      return lockedError;
    }
  }

  if (typeof value !== "string" && value !== null) {
    return { error: { message: "Invalid form data" }, data: null };
  }

  switch (field) {
    case "supplierId": {
      // Purchase orders can be raised before the supplier is known, so this is
      // the step that attaches the supplier: keep the order currency in sync
      // and create the supplier interaction the order hangs off (documents,
      // emails, quotes) when it does not have one yet.
      let currencyCode: string | undefined;
      let exchangeRate: number | undefined;
      if (value && ids.length === 1) {
        const supplier = await client
          ?.from("supplier")
          .select("currencyCode")
          .eq("id", value)
          .single();

        if (supplier.data?.currencyCode) {
          currencyCode = supplier.data.currencyCode;
          const currency = await getCurrencyByCode(
            client,
            companyGroupId,
            currencyCode
          );
          exchangeRate = currency.data?.exchangeRate ?? 1;
        }
      }

      let supplierInteractionId: string | undefined;
      if (value) {
        const orders = await client
          .from("purchaseOrder")
          .select("id, supplierInteractionId")
          .in("id", ids as string[]);
        const needsInteraction = (orders.data ?? []).some(
          (order) => !order.supplierInteractionId
        );
        if (needsInteraction) {
          const interaction = await insertSupplierInteraction(
            client,
            companyId,
            value
          );
          if (interaction.error) {
            return interaction;
          }
          supplierInteractionId = interaction.data?.id;
        }
      }

      return await client
        .from("purchaseOrder")
        .update({
          supplierId: value ?? null,
          ...(currencyCode
            ? { currencyCode, exchangeRate: exchangeRate ?? 1 }
            : {}),
          ...(supplierInteractionId ? { supplierInteractionId } : {}),
          updatedBy: userId,
          updatedAt: new Date().toISOString()
        })
        .in("id", ids as string[]);
    }
    case "receiptRequestedDate":
    case "locationId":
    case "deliveryDate":
      return await client
        .from("purchaseOrderDelivery")
        .update({
          [field]: value ?? undefined,
          updatedBy: userId,
          updatedAt: new Date().toISOString()
        })
        .in("id", ids as string[]);
    case "receiptPromisedDate":
      const lineUpdates = await client
        .from("purchaseOrderLine")
        .update({
          promisedDate: value ?? undefined,
          updatedBy: userId,
          updatedAt: new Date().toISOString()
        })
        .in("purchaseOrderId", ids as string[])
        .is("promisedDate", null);

      if (lineUpdates.error) {
        return lineUpdates;
      }

      return await client
        .from("purchaseOrderDelivery")
        .update({
          [field]: value ?? undefined,
          updatedBy: userId,
          updatedAt: new Date().toISOString()
        })
        .in("id", ids as string[]);
    case "currencyCode":
      if (value) {
        const currency = await getCurrencyByCode(
          client,
          companyGroupId,
          value as string
        );
        if (currency.data) {
          return await client
            .from("purchaseOrder")
            .update({
              currencyCode: value as string,
              exchangeRate: currency.data.exchangeRate,
              updatedBy: userId,
              updatedAt: new Date().toISOString()
            })
            .in("id", ids as string[]);
        }
      }
    // don't break -- just let it catch the next case
    case "supplierContactId":
    case "supplierLocationId":
    case "supplierReference":
    case "exchangeRate":
    case "orderDate":
      return await client
        .from("purchaseOrder")
        .update({
          [field]: value ? value : null,
          updatedBy: userId,
          updatedAt: new Date().toISOString()
        })
        .in("id", ids as string[]);
    default:
      return { error: { message: "Invalid field" }, data: null };
  }
}
