import { describe, expect, it, vi } from "vitest";

vi.mock("@carbon/auth/auth.server", () => ({
  requirePermissions: vi.fn()
}));

vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: vi.fn()
}));

const {
  getActiveSupplierAccount,
  getSupplierPortalPurchaseOrder,
  getSupplierPortalPurchaseOrderLines,
  getSupplierPortalPurchaseOrders,
  getSupplierPortalDeliveryNotes,
  getSupplierPortalDeliveryNoteLineCounts,
  getSupplierPortalProfile,
  buildSupplierPortalDeliveryReceiptLines,
  buildSupplierPortalDeliveryNoteHeaderFields
} = await import("./supplier-portal.server");

function createQueryMock(result: unknown = { data: [], error: null }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const query = {
    calls,
    from(table: string) {
      calls.push({ method: "from", args: [table] });
      return query;
    },
    select(columns: string, options?: unknown) {
      calls.push({ method: "select", args: [columns, options] });
      return query;
    },
    eq(column: string, value: unknown) {
      calls.push({ method: "eq", args: [column, value] });
      return query;
    },
    contains(column: string, value: unknown) {
      calls.push({ method: "contains", args: [column, value] });
      return query;
    },
    not(column: string, operator: string, value: unknown) {
      calls.push({ method: "not", args: [column, operator, value] });
      return query;
    },
    in(column: string, value: unknown) {
      calls.push({ method: "in", args: [column, value] });
      return query;
    },
    order(column: string, options?: unknown) {
      calls.push({ method: "order", args: [column, options] });
      return query;
    },
    limit(count: number) {
      calls.push({ method: "limit", args: [count] });
      return query;
    },
    single() {
      calls.push({ method: "single", args: [] });
      return result;
    },
    maybeSingle() {
      calls.push({ method: "maybeSingle", args: [] });
      return result;
    },
    then(resolve: (value: unknown) => void) {
      resolve(result);
    }
  };

  return query;
}

describe("supplier portal server queries", () => {
  it("loads only an active supplier account for the current user and company", async () => {
    const client = createQueryMock({
      data: { supplierId: "sup_1" },
      error: null
    });

    await getActiveSupplierAccount(client as never, {
      userId: "user_1",
      companyId: "company_1"
    });

    expect(client.calls).toEqual([
      { method: "from", args: ["supplierAccount"] },
      { method: "select", args: ["supplierId", undefined] },
      { method: "eq", args: ["id", "user_1"] },
      { method: "eq", args: ["companyId", "company_1"] },
      { method: "eq", args: ["active", true] },
      { method: "single", args: [] }
    ]);
  });

  it("scopes portal supplier profile by company and supplier", async () => {
    const client = createQueryMock({ data: null, error: null });

    await getSupplierPortalProfile(client as never, {
      companyId: "company_1",
      supplierId: "sup_1"
    });

    expect(client.calls).toEqual([
      { method: "from", args: ["supplier"] },
      { method: "select", args: ["*", undefined] },
      { method: "eq", args: ["id", "sup_1"] },
      { method: "eq", args: ["companyId", "company_1"] },
      { method: "maybeSingle", args: [] }
    ]);
  });
  it("scopes portal purchase order lists by company, supplier, and visible statuses", async () => {
    const client = createQueryMock();

    await getSupplierPortalPurchaseOrders(client as never, {
      companyId: "company_1",
      supplierId: "sup_1"
    });

    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["companyId", "company_1"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["supplierId", "sup_1"]
    });
    expect(client.calls).toContainEqual({
      method: "in",
      args: [
        "status",
        [
          "To Receive",
          "To Receive and Invoice",
          "To Invoice",
          "Completed",
          "Closed"
        ]
      ]
    });
  });

  it("scopes portal purchase order details by id, company, supplier, and visible statuses", async () => {
    const client = createQueryMock({ data: null, error: null });

    await getSupplierPortalPurchaseOrder(client as never, {
      purchaseOrderId: "po_1",
      companyId: "company_1",
      supplierId: "sup_1"
    });

    expect(client.calls).toContainEqual({ method: "eq", args: ["id", "po_1"] });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["companyId", "company_1"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["supplierId", "sup_1"]
    });
    expect(client.calls).toContainEqual({ method: "maybeSingle", args: [] });
  });

  it("builds receipt lines only for selected purchase order quantities", () => {
    const lines = buildSupplierPortalDeliveryReceiptLines({
      companyId: "company_1",
      userId: "supplier_user_1",
      selectedLines: [
        { purchaseOrderLineId: "pol_1", quantity: 2 },
        { purchaseOrderLineId: "pol_2", quantity: 0 }
      ],
      purchaseOrderLines: [
        {
          id: "pol_1",
          itemId: "item_1",
          purchaseQuantity: 5,
          quantityReceived: 1,
          quantityShipped: 1,
          conversionFactor: 10,
          unitPrice: 30,
          taxAmount: 5,
          shippingCost: 15,
          inventoryUnitOfMeasureCode: "EA",
          purchaseOrderLineType: "Part",
          locationId: "loc_1",
          storageUnitId: null
        },
        {
          id: "pol_2",
          itemId: "item_2",
          purchaseQuantity: 3,
          quantityReceived: 0,
          quantityShipped: 0,
          conversionFactor: 1,
          unitPrice: 7,
          taxAmount: 0,
          shippingCost: 0,
          inventoryUnitOfMeasureCode: "EA",
          purchaseOrderLineType: "Part",
          locationId: "loc_1",
          storageUnitId: null
        }
      ],
      itemTrackingTypesByItemId: new Map([["item_1", "Batch"]]),
      defaultStorageUnitByItemLocation: new Map([["item_1::loc_1", "shelf_1"]]),
      isOutsideOperation: false
    });

    expect(lines).toEqual([
      {
        lineId: "pol_1",
        companyId: "company_1",
        itemId: "item_1",
        orderQuantity: 50,
        outstandingQuantity: 40,
        receivedQuantity: 20,
        expectedQuantity: 20,
        conversionFactor: 10,
        requiresSerialTracking: false,
        requiresBatchTracking: true,
        unitPrice: 3.4,
        unitOfMeasure: "EA",
        locationId: "loc_1",
        storageUnitId: "shelf_1",
        createdBy: "supplier_user_1"
      }
    ]);
  });

  it("rejects supplier delivery quantities greater than the outstanding purchase quantity", () => {
    expect(() =>
      buildSupplierPortalDeliveryReceiptLines({
        companyId: "company_1",
        userId: "supplier_user_1",
        selectedLines: [{ purchaseOrderLineId: "pol_1", quantity: 5 }],
        purchaseOrderLines: [
          {
            id: "pol_1",
            itemId: "item_1",
            purchaseQuantity: 5,
            quantityReceived: 2,
            quantityShipped: 2,
            conversionFactor: 1,
            unitPrice: 30,
            taxAmount: 0,
            shippingCost: 0,
            inventoryUnitOfMeasureCode: "EA",
            purchaseOrderLineType: "Part",
            locationId: "loc_1",
            storageUnitId: null
          }
        ],
        itemTrackingTypesByItemId: new Map(),
        defaultStorageUnitByItemLocation: new Map(),
        isOutsideOperation: false
      })
    ).toThrow(
      "Delivery quantity exceeds remaining shipment quantity for line pol_1"
    );
  });

  it("normalizes supplier delivery note header fields for receipt-compatible storage", () => {
    expect(
      buildSupplierPortalDeliveryNoteHeaderFields({
        externalDocumentId: " DN-2026-001 ",
        contractNumber: " CON-001 ",
        receivingDepartment: " ",
        receiverContactName: "仓库收货员",
        receiverContactPhone: "021-10000000",
        senderContactName: "金山发货员",
        senderContactPhone: "18602109511",
        shippingMethodId: "ship_1"
      })
    ).toEqual({
      externalDocumentId: "DN-2026-001",
      contractNumber: "CON-001",
      receivingDepartment: null,
      receiverContactName: "仓库收货员",
      receiverContactPhone: "021-10000000",
      senderContactName: "金山发货员",
      senderContactPhone: "18602109511",
      shippingMethodId: "ship_1"
    });
  });
  it("scopes portal purchase order lines by purchase order and company", async () => {
    const client = createQueryMock();

    await getSupplierPortalPurchaseOrderLines(client as never, {
      purchaseOrderId: "po_1",
      companyId: "company_1"
    });

    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["purchaseOrderId", "po_1"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["companyId", "company_1"]
    });
  });

  it("scopes portal delivery note lists by company, supplier, and purchase-order source", async () => {
    const client = createQueryMock();

    await getSupplierPortalDeliveryNotes(client as never, {
      companyId: "company_1",
      supplierId: "sup_1"
    });

    expect(client.calls).toContainEqual({
      method: "from",
      args: ["receipt"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["companyId", "company_1"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["supplierId", "sup_1"]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["sourceDocument", "Purchase Order"]
    });
    expect(client.calls).toContainEqual({
      method: "contains",
      args: ["customFields", { origin: "supplier_portal" }]
    });
    expect(client.calls).toContainEqual({
      method: "order",
      args: ["createdAt", { ascending: false }]
    });
  });

  it("scopes portal delivery note line counts by receipt ids and company", async () => {
    const client = createQueryMock();

    await getSupplierPortalDeliveryNoteLineCounts(client as never, {
      receiptIds: ["rec_1", "rec_2"],
      companyId: "company_1"
    });

    expect(client.calls).toContainEqual({
      method: "from",
      args: ["receiptLines"]
    });
    expect(client.calls).toContainEqual({
      method: "select",
      args: ["receiptId", undefined]
    });
    expect(client.calls).toContainEqual({
      method: "eq",
      args: ["companyId", "company_1"]
    });
    expect(client.calls).toContainEqual({
      method: "in",
      args: ["receiptId", ["rec_1", "rec_2"]]
    });
  });
});
