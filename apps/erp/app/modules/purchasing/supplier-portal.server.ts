import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { Database } from "@carbon/database";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Transaction } from "kysely";
import { interpolateSequenceDate } from "~/utils/string";

export const SUPPLIER_PORTAL_PURCHASE_ORDER_STATUSES = [
  "To Receive",
  "To Receive and Invoice",
  "To Invoice",
  "Completed",
  "Closed"
] as const;

const SUPPLIER_PORTAL_RECEIPT_LINE_TYPES = [
  "Part",
  "Material",
  "Tool",
  "Fixture",
  "Consumable"
] as const;

type SupplierPortalContext = {
  client: SupabaseClient<Database>;
  userId: string;
  companyId: string;
  supplierId: string;
};

type SupplierDeliverySelection = {
  purchaseOrderLineId: string;
  quantity: number;
  /** 模板中填写的单位代码；为空时沿用采购订单行的库存单位 */
  unitOfMeasure?: string | null;
  /** 模板中填写的库位；为空时沿用采购订单行/默认库位 */
  storageUnitId?: string | null;
};

type SupplierPortalDeliveryNoteHeaderInput = {
  externalDocumentId?: string | null;
  contractNumber?: string | null;
  receivingDepartment?: string | null;
  receiverContactName?: string | null;
  receiverContactPhone?: string | null;
  senderContactName?: string | null;
  senderContactPhone?: string | null;
  shippingMethodId?: string | null;
};

export function buildSupplierPortalDeliveryNoteHeaderFields(
  input: SupplierPortalDeliveryNoteHeaderInput = {}
) {
  const clean = (value: string | null | undefined) => {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  };

  return {
    externalDocumentId: clean(input.externalDocumentId),
    contractNumber: clean(input.contractNumber),
    receivingDepartment: clean(input.receivingDepartment),
    receiverContactName: clean(input.receiverContactName),
    receiverContactPhone: clean(input.receiverContactPhone),
    senderContactName: clean(input.senderContactName),
    senderContactPhone: clean(input.senderContactPhone),
    shippingMethodId: clean(input.shippingMethodId)
  };
}

type SupplierPortalPurchaseOrderLineForDelivery = {
  id: string | null;
  itemId: string | null;
  purchaseQuantity: number | null;
  quantityReceived: number | null;
  quantityShipped?: number | null;
  conversionFactor: number | null;
  unitPrice: number | null;
  taxAmount: number | null;
  shippingCost: number | null;
  inventoryUnitOfMeasureCode: string | null;
  purchaseOrderLineType: string | null;
  locationId: string | null;
  storageUnitId: string | null;
};

type SupplierPortalReceiptLineInsert = {
  lineId: string;
  companyId: string;
  itemId: string;
  orderQuantity: number;
  outstandingQuantity: number;
  receivedQuantity: number;
  expectedQuantity: number;
  conversionFactor: number;
  requiresSerialTracking: boolean;
  requiresBatchTracking: boolean;
  unitPrice: number;
  unitOfMeasure: string;
  locationId: string | null;
  storageUnitId: string | null;
  createdBy: string;
};

export async function getActiveSupplierAccount(
  client: SupabaseClient<Database>,
  args: {
    userId: string;
    companyId: string;
  }
) {
  return client
    .from("supplierAccount")
    .select("supplierId")
    .eq("id", args.userId)
    .eq("companyId", args.companyId)
    .eq("active", true)
    .single();
}

export async function requireSupplierAccount(
  request: Request
): Promise<SupplierPortalContext> {
  const { companyId, userId } = await requirePermissions(request, {
    role: "supplier"
  });

  const client = getCarbonServiceRole();
  const account = await getActiveSupplierAccount(client, { userId, companyId });

  if (account.error || !account.data?.supplierId) {
    throw new Response("Supplier account not found", { status: 403 });
  }

  return {
    client,
    userId,
    companyId,
    supplierId: account.data.supplierId
  };
}

export async function getSupplierPortalProfile(
  client: SupabaseClient<Database>,
  args: {
    companyId: string;
    supplierId: string;
  }
) {
  return client
    .from("supplier")
    .select("*")
    .eq("id", args.supplierId)
    .eq("companyId", args.companyId)
    .maybeSingle();
}

/**
 * A supplier contact can be linked to the same supplier in more than one
 * buyer company (for example the same vendor supplies two plants). The portal
 * session is scoped to one company, so expose the selectable companies here.
 */
export async function getSupplierPortalCompanies(
  client: SupabaseClient<Database>,
  userId: string
) {
  const accounts = await client
    .from("supplierAccount")
    .select("companyId, supplierId")
    .eq("id", userId)
    .eq("active", true);

  if (accounts.error) {
    return { data: [], error: accounts.error };
  }
  if (!accounts.data?.length) {
    return { data: [], error: null };
  }

  const companyIds = Array.from(
    new Set(
      accounts.data
        .map((account) => account.companyId)
        .filter((id): id is string => Boolean(id))
    )
  );

  const companies = await client
    .from("company")
    .select("id, name")
    .in("id", companyIds);

  if (companies.error) {
    return { data: [], error: companies.error };
  }

  const companyNameById = new Map(
    (companies.data ?? []).map((company) => [company.id, company.name])
  );
  const data = accounts.data
    .filter((account) => companyNameById.has(account.companyId))
    .map((account) => ({
      companyId: account.companyId,
      supplierId: account.supplierId,
      companyName: companyNameById.get(account.companyId) ?? account.companyId
    }))
    .sort((a, b) => a.companyName.localeCompare(b.companyName));

  return { data, error: null };
}
export async function getSupplierPortalPurchaseOrders(
  client: SupabaseClient<Database>,
  args: {
    companyId: string;
    supplierId: string;
  }
) {
  return client
    .from("purchaseOrders")
    .select("*", { count: "exact" })
    .eq("companyId", args.companyId)
    .eq("supplierId", args.supplierId)
    .in("status", [...SUPPLIER_PORTAL_PURCHASE_ORDER_STATUSES])
    .order("purchaseOrderId", { ascending: false });
}

export async function getSupplierPortalPurchaseOrder(
  client: SupabaseClient<Database>,
  args: {
    purchaseOrderId: string;
    companyId: string;
    supplierId: string;
  }
) {
  return client
    .from("purchaseOrders")
    .select("*")
    .eq("id", args.purchaseOrderId)
    .eq("companyId", args.companyId)
    .eq("supplierId", args.supplierId)
    .in("status", [...SUPPLIER_PORTAL_PURCHASE_ORDER_STATUSES])
    .maybeSingle();
}

export async function getSupplierPortalPurchaseOrderLines(
  client: SupabaseClient<Database>,
  args: {
    purchaseOrderId: string;
    companyId: string;
  }
) {
  return client
    .from("purchaseOrderLines")
    .select("*")
    .eq("purchaseOrderId", args.purchaseOrderId)
    .eq("companyId", args.companyId)
    .order("sortOrder", { ascending: true })
    .order("createdAt", { ascending: true });
}

export async function getUnitNamesByCode(
  client: SupabaseClient<Database>,
  companyId: string,
  codes: Array<string | null | undefined>
): Promise<Record<string, string>> {
  const unitCodes = Array.from(
    new Set(codes.filter((code): code is string => Boolean(code)))
  );
  if (unitCodes.length === 0) return {};

  const { data } = await client
    .from("unitOfMeasure")
    .select("code, name")
    .eq("companyId", companyId)
    .in("code", unitCodes);

  const names: Record<string, string> = {};
  for (const unit of data ?? []) {
    if (unit.code && unit.name) names[unit.code] = unit.name;
  }
  return names;
}

export async function getSupplierPortalDeliveryNote(
  client: SupabaseClient<Database>,
  args: {
    receiptId: string;
    companyId: string;
    supplierId: string;
  }
) {
  return client
    .from("receipt")
    .select("*")
    .eq("id", args.receiptId)
    .eq("companyId", args.companyId)
    .eq("supplierId", args.supplierId)
    .eq("sourceDocument", "Purchase Order")
    .contains("customFields", { origin: "supplier_portal" })
    .maybeSingle();
}

export async function getSupplierPortalDeliveryNotes(
  client: SupabaseClient<Database>,
  args: {
    companyId: string;
    supplierId: string;
  }
) {
  return client
    .from("receipt")
    .select("*", { count: "exact" })
    .eq("companyId", args.companyId)
    .eq("supplierId", args.supplierId)
    .eq("sourceDocument", "Purchase Order")
    .contains("customFields", { origin: "supplier_portal" })
    .order("createdAt", { ascending: false });
}
export async function getSupplierPortalDeliveryNoteLineCounts(
  client: SupabaseClient<Database>,
  args: {
    receiptIds: string[];
    companyId: string;
  }
) {
  if (args.receiptIds.length === 0) {
    return { data: [], error: null };
  }

  return client
    .from("receiptLines")
    .select("receiptId")
    .eq("companyId", args.companyId)
    .in("receiptId", args.receiptIds);
}
export async function getSupplierPortalDeliveryNoteLines(
  client: SupabaseClient<Database>,
  args: {
    receiptId: string;
    companyId: string;
  }
) {
  return client
    .from("receiptLines")
    .select("*")
    .eq("receiptId", args.receiptId)
    .eq("companyId", args.companyId);
}

export function buildSupplierPortalDeliveryReceiptLines(args: {
  companyId: string;
  userId: string;
  selectedLines: SupplierDeliverySelection[];
  purchaseOrderLines: SupplierPortalPurchaseOrderLineForDelivery[];
  itemTrackingTypesByItemId: Map<string, string | null>;
  defaultStorageUnitByItemLocation: Map<string, string>;
  isOutsideOperation: boolean;
}): SupplierPortalReceiptLineInsert[] {
  const selectionByLineId = new Map(
    args.selectedLines
      .filter((line) => line.quantity > 0)
      .map((line) => [line.purchaseOrderLineId, line])
  );

  const receiptLines: SupplierPortalReceiptLineInsert[] = [];

  for (const line of args.purchaseOrderLines) {
    const selection = line.id ? selectionByLineId.get(line.id) : undefined;
    if (!line.id || !selection) continue;

    const selectedQuantity = selection.quantity;
    if (selectedQuantity <= 0) continue;

    if (!line.itemId || !line.purchaseQuantity) {
      throw new Error(`Purchase order line ${line.id} cannot be delivered`);
    }

    if (
      line.purchaseOrderLineType === "Service" ||
      line.purchaseOrderLineType === "G/L Account"
    ) {
      throw new Error(`Purchase order line ${line.id} cannot be delivered`);
    }

    const previouslyShippedQuantity = Number(line.quantityShipped ?? 0);
    const purchaseQuantity = Number(line.purchaseQuantity);
    const outstandingPurchaseQuantity = Math.max(
      purchaseQuantity - previouslyShippedQuantity,
      0
    );

    if (selectedQuantity > outstandingPurchaseQuantity) {
      throw new Error(
        `Delivery quantity exceeds remaining shipment quantity for line ${line.id}`
      );
    }

    const conversionFactor = Number(line.conversionFactor ?? 1);
    const unitPrice = Number(line.unitPrice ?? 0);
    const shippingAndTaxUnitCost =
      (Number(line.taxAmount ?? 0) + Number(line.shippingCost ?? 0)) /
      (purchaseQuantity * conversionFactor);
    const itemTrackingType = args.itemTrackingTypesByItemId.get(line.itemId);
    const storageUnitKey = `${line.itemId}::${line.locationId ?? ""}`;
    const receivedQuantity = selectedQuantity * conversionFactor;

    receiptLines.push({
      lineId: line.id,
      companyId: args.companyId,
      itemId: line.itemId,
      orderQuantity: purchaseQuantity * conversionFactor,
      outstandingQuantity: outstandingPurchaseQuantity * conversionFactor,
      receivedQuantity,
      expectedQuantity: receivedQuantity,
      conversionFactor,
      requiresSerialTracking:
        itemTrackingType === "Serial" && !args.isOutsideOperation,
      requiresBatchTracking:
        itemTrackingType === "Batch" && !args.isOutsideOperation,
      unitPrice: unitPrice / conversionFactor + shippingAndTaxUnitCost,
      unitOfMeasure:
        selection.unitOfMeasure ?? line.inventoryUnitOfMeasureCode ?? "EA",
      locationId: line.locationId ?? null,
      storageUnitId:
        selection.storageUnitId ??
        line.storageUnitId ??
        args.defaultStorageUnitByItemLocation.get(storageUnitKey) ??
        null,
      createdBy: args.userId
    });
  }

  if (receiptLines.length === 0) {
    throw new Error("Select at least one deliverable purchase order line");
  }

  return receiptLines;
}

export async function notifySupplierPortalDeliveryNote(
  db: Kysely<KyselyDatabase>,
  args: {
    receiptId: string;
    companyId: string;
    supplierId: string;
    userId: string;
  }
) {
  return db.transaction().execute(async (trx) => {
    const receipt = await trx
      .selectFrom("receipt")
      .select(["id", "receiptId", "status"])
      .where("id", "=", args.receiptId)
      .where("companyId", "=", args.companyId)
      .where("supplierId", "=", args.supplierId)
      .where("sourceDocument", "=", "Purchase Order")
      .executeTakeFirst();

    if (!receipt?.id) {
      throw new Error("Delivery note not found");
    }

    if (receipt.status !== "Draft") {
      throw new Error("Only draft delivery notes can be notified");
    }

    const line = await trx
      .selectFrom("receiptLine")
      .select("id")
      .where("receiptId", "=", receipt.id)
      .where("companyId", "=", args.companyId)
      .limit(1)
      .executeTakeFirst();

    if (!line?.id) {
      throw new Error("Delivery note has no lines to notify");
    }

    await trx
      .updateTable("receipt")
      .set({
        status: "Pending",
        updatedBy: args.userId,
        updatedAt: new Date().toISOString()
      })
      .where("id", "=", receipt.id)
      .where("companyId", "=", args.companyId)
      .where("supplierId", "=", args.supplierId)
      .where("status", "=", "Draft")
      .executeTakeFirstOrThrow();

    return receipt;
  });
}
export async function createSupplierPortalDeliveryNote(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    supplierId: string;
    userId: string;
    purchaseOrderId: string;
    selectedLines: SupplierDeliverySelection[];
    header?: SupplierPortalDeliveryNoteHeaderInput;
    customFields?: Record<string, unknown>;
  }
) {
  const selectedLines = args.selectedLines.filter((line) => line.quantity > 0);

  if (selectedLines.length === 0) {
    throw new Error("Select at least one purchase order line");
  }

  return db.transaction().execute(async (trx) => {
    const purchaseOrder = await trx
      .selectFrom("purchaseOrders")
      .select([
        "id",
        "purchaseOrderId",
        "supplierId",
        "supplierInteractionId",
        "companyId",
        "locationId",
        "purchaseOrderType",
        "status"
      ])
      .where("id", "=", args.purchaseOrderId)
      .where("companyId", "=", args.companyId)
      .where("supplierId", "=", args.supplierId)
      .where("status", "in", [...SUPPLIER_PORTAL_PURCHASE_ORDER_STATUSES])
      .executeTakeFirst();

    if (!purchaseOrder?.id || !purchaseOrder.purchaseOrderId) {
      throw new Error("Purchase order not found for supplier");
    }

    const selectedLineIds = selectedLines.map(
      (line) => line.purchaseOrderLineId
    );
    const purchaseOrderLines = await trx
      .selectFrom("purchaseOrderLine")
      .select([
        "id",
        "itemId",
        "purchaseQuantity",
        "quantityReceived",
        "quantityShipped",
        "conversionFactor",
        "unitPrice",
        "taxAmount",
        "shippingCost",
        "inventoryUnitOfMeasureCode",
        "purchaseOrderLineType",
        "locationId",
        "storageUnitId"
      ])
      .where("purchaseOrderId", "=", purchaseOrder.id)
      .where("companyId", "=", args.companyId)
      .where("id", "in", selectedLineIds)
      .where("purchaseOrderLineType", "in", [
        ...SUPPLIER_PORTAL_RECEIPT_LINE_TYPES
      ])
      .execute();

    if (purchaseOrderLines.length !== selectedLineIds.length) {
      throw new Error("One or more selected purchase order lines are invalid");
    }

    const itemIds = purchaseOrderLines
      .map((line) => line.itemId)
      .filter((itemId): itemId is string => !!itemId);

    const items = itemIds.length
      ? await trx
          .selectFrom("item")
          .select(["id", "itemTrackingType"])
          .where("id", "in", itemIds)
          .execute()
      : [];

    const pickMethods = itemIds.length
      ? await trx
          .selectFrom("pickMethod")
          .select(["itemId", "locationId", "defaultStorageUnitId"])
          .where("itemId", "in", itemIds)
          .execute()
      : [];

    const itemTrackingTypesByItemId = new Map(
      items.map((item) => [item.id, item.itemTrackingType])
    );
    const defaultStorageUnitByItemLocation = new Map<string, string>();
    for (const pickMethod of pickMethods) {
      if (pickMethod.defaultStorageUnitId) {
        defaultStorageUnitByItemLocation.set(
          `${pickMethod.itemId}::${pickMethod.locationId ?? ""}`,
          pickMethod.defaultStorageUnitId
        );
      }
    }

    const receiptLineItems = buildSupplierPortalDeliveryReceiptLines({
      companyId: args.companyId,
      userId: args.userId,
      selectedLines,
      purchaseOrderLines,
      itemTrackingTypesByItemId,
      defaultStorageUnitByItemLocation,
      isOutsideOperation:
        purchaseOrder.purchaseOrderType === "Outside Processing"
    });

    const selectedQuantityByLineId = new Map(
      selectedLines.map((line) => [line.purchaseOrderLineId, line.quantity])
    );

    for (const line of purchaseOrderLines) {
      if (!line.id) continue;
      const selectedQuantity = selectedQuantityByLineId.get(line.id) ?? 0;
      if (selectedQuantity <= 0) continue;

      await trx
        .updateTable("purchaseOrderLine")
        .set({
          quantityShipped: Number(line.quantityShipped ?? 0) + selectedQuantity,
          updatedBy: args.userId
        })
        .where("id", "=", line.id)
        .where("companyId", "=", args.companyId)
        .execute();
    }

    const receiptIdReadable = await getNextReceiptSequence(
      trx,
      args.companyId,
      args.userId
    );
    const receipt = await trx
      .insertInto("receipt")
      .values({
        receiptId: receiptIdReadable,
        sourceDocument: "Purchase Order",
        sourceDocumentId: purchaseOrder.id,
        sourceDocumentReadableId: purchaseOrder.purchaseOrderId,
        supplierId: args.supplierId,
        supplierInteractionId: purchaseOrder.supplierInteractionId,
        companyId: args.companyId,
        locationId: purchaseOrder.locationId,
        createdBy: args.userId,
        ...buildSupplierPortalDeliveryNoteHeaderFields(args.header),
        customFields: {
          origin: "supplier_portal",
          supplierSubmittedBy: args.userId,
          ...(args.customFields ?? {})
        }
      })
      .returning(["id", "receiptId"])
      .executeTakeFirstOrThrow();

    await trx
      .insertInto("receiptLine")
      .values(
        receiptLineItems.map((line) => ({
          ...line,
          receiptId: receipt.id,
          locationId: purchaseOrder.locationId ?? line.locationId
        }))
      )
      .execute();

    return receipt;
  });
}

async function getNextReceiptSequence(
  trx: Transaction<KyselyDatabase>,
  companyId: string,
  userId: string
) {
  const sequence = await trx
    .selectFrom("sequence")
    .selectAll()
    .where("table", "=", "receipt")
    .where("companyId", "=", companyId)
    .executeTakeFirstOrThrow();

  const { prefix, suffix, next, size, step } = sequence;
  if (!Number.isInteger(next)) throw new Error("Next is not an integer");
  if (!Number.isInteger(step)) throw new Error("Step is not an integer");
  if (!Number.isInteger(size)) throw new Error("Size is not an integer");

  const nextValue = next + step;
  const nextSequence = nextValue.toString().padStart(size, "0");

  await trx
    .updateTable("sequence")
    .set({
      next: nextValue,
      updatedBy: userId
    })
    .where("table", "=", "receipt")
    .where("companyId", "=", companyId)
    .execute();

  return `${interpolateSequenceDate(prefix)}${nextSequence}${interpolateSequenceDate(
    suffix
  )}`;
}
