import { describe, expect, it, vi } from "vitest";

vi.mock("@carbon/auth", () => ({
  error: vi.fn(),
  success: vi.fn()
}));

vi.mock("@carbon/auth/auth.server", () => ({
  requirePermissions: vi.fn()
}));

vi.mock("~/modules/settings", () => ({
  getNextSequence: vi.fn()
}));

vi.mock("../items/items.service", () => ({
  getItemStorageUnitQuantities: vi.fn()
}));

const { createReceiptFromSupplierDeliveryNote } = await import(
  "./inventory.service"
);

type TableState = {
  receiptRows: Record<string, any>[];
  receiptLineRows: Record<string, any>[];
  sequenceRows: Record<string, any>[];
  insertedReceipts: Record<string, any>[];
  insertedReceiptLines: Record<string, any>[];
  updatedReceipts: Record<string, any>[];
};

function createTransactionMock(state: TableState) {
  const trx = {
    selectFrom(table: string) {
      const query: any = {
        table,
        selected: undefined as string[] | undefined,
        whereClauses: [] as Array<[string, string, unknown]>,
        selectAll() {
          return query;
        },
        select(columns: string[]) {
          query.selected = columns;
          return query;
        },
        where(column: string, op: string, value: unknown) {
          query.whereClauses.push([column, op, value]);
          return query;
        },
        executeTakeFirst() {
          return query.execute().then((rows: Record<string, any>[]) => rows[0]);
        },
        executeTakeFirstOrThrow() {
          return query.executeTakeFirst().then((row: Record<string, any>) => {
            if (!row) throw new Error("Not found");
            return row;
          });
        },
        execute() {
          const rows =
            table === "receipt"
              ? state.receiptRows
              : table === "receiptLine"
                ? state.receiptLineRows
                : state.sequenceRows;
          return Promise.resolve(
            rows.filter((row) =>
              query.whereClauses.every(
                ([column, , value]) => row[column] === value
              )
            )
          );
        }
      };
      return query;
    },
    insertInto(table: string) {
      const query: any = {
        row: undefined as any,
        values(value: any) {
          query.row = value;
          return query;
        },
        returning() {
          return query;
        },
        executeTakeFirstOrThrow() {
          const row = Array.isArray(query.row) ? query.row[0] : query.row;
          if (table === "receipt") {
            const inserted = { ...row, id: row.id ?? "new_receipt_id" };
            state.insertedReceipts.push(inserted);
            return Promise.resolve({
              id: inserted.id,
              receiptId: inserted.receiptId
            });
          }
          throw new Error("Unexpected insertTakeFirst");
        },
        execute() {
          if (table === "receiptLine") {
            state.insertedReceiptLines.push(...query.row);
          }
          return Promise.resolve([]);
        }
      };
      return query;
    },
    updateTable(table: string) {
      const query: any = {
        update: undefined as any,
        set(value: any) {
          query.update = value;
          return query;
        },
        where() {
          return query;
        },
        execute() {
          if (table === "sequence")
            state.sequenceRows[0] = {
              ...state.sequenceRows[0],
              ...query.update
            };
          return Promise.resolve([]);
        },
        executeTakeFirstOrThrow() {
          if (table === "receipt") state.updatedReceipts.push(query.update);
          return Promise.resolve(query.update);
        }
      };
      return query;
    }
  };
  return trx;
}

function createDb(state: TableState) {
  return {
    transaction() {
      return {
        execute(callback: (trx: unknown) => Promise<unknown>) {
          return callback(createTransactionMock(state));
        }
      };
    }
  };
}

describe("supplier delivery notes", () => {
  it("creates a draft receipt from a notified supplier delivery note", async () => {
    const state: TableState = {
      receiptRows: [
        {
          id: "delivery_1",
          receiptId: "DN000001",
          sourceDocument: "Purchase Order",
          sourceDocumentId: "po_1",
          sourceDocumentReadableId: "PO000001",
          supplierId: "supplier_1",
          supplierInteractionId: null,
          companyId: "company_1",
          locationId: "loc_1",
          status: "Pending",
          externalDocumentId: "DN-EXT-001",
          contractNumber: "CON-2026-001",
          receivingDepartment: "仓库一部",
          receiverContactName: "收货员A",
          receiverContactPhone: "021-10000000",
          senderContactName: "供应商联系人",
          senderContactPhone: "18602109511",
          shippingMethodId: "ship_1",
          qualityInspectionResult: "All Qualified",
          qualityInspectionNotes: "来料外观正常",
          packagingCondition: "Intact",
          packagingNotes: "木箱完好",
          acceptanceConclusion: "Accept",
          acceptanceNotes: "按送货单转收据",
          customFields: { origin: "supplier_portal" }
        }
      ],
      receiptLineRows: [
        {
          receiptId: "delivery_1",
          lineId: "pol_1",
          companyId: "company_1",
          itemId: "item_1",
          orderQuantity: 10,
          outstandingQuantity: 10,
          receivedQuantity: 4,
          expectedQuantity: 4,
          conversionFactor: 1,
          requiresSerialTracking: false,
          requiresBatchTracking: false,
          unitPrice: 2,
          unitOfMeasure: "EA",
          locationId: "loc_1",
          storageUnitId: "bin_1"
        }
      ],
      sequenceRows: [
        {
          table: "receipt",
          companyId: "company_1",
          prefix: "R",
          suffix: "",
          next: 1,
          size: 5,
          step: 1
        }
      ],
      insertedReceipts: [],
      insertedReceiptLines: [],
      updatedReceipts: []
    };

    const result = await createReceiptFromSupplierDeliveryNote(
      createDb(state) as never,
      { deliveryNoteId: "delivery_1", companyId: "company_1", userId: "user_1" }
    );

    expect(result).toEqual({ id: "new_receipt_id", receiptId: "R00002" });
    expect(state.insertedReceipts[0]).toMatchObject({
      receiptId: "R00002",
      externalDocumentId: "DN000001",
      status: "Draft",
      contractNumber: "CON-2026-001",
      receivingDepartment: "仓库一部",
      receiverContactName: "收货员A",
      receiverContactPhone: "021-10000000",
      senderContactName: "供应商联系人",
      senderContactPhone: "18602109511",
      shippingMethodId: "ship_1",
      qualityInspectionResult: "All Qualified",
      qualityInspectionNotes: "来料外观正常",
      packagingCondition: "Intact",
      packagingNotes: "木箱完好",
      acceptanceConclusion: "Accept",
      acceptanceNotes: "按送货单转收据",
      customFields: {
        origin: "supplier_delivery_note",
        sourceDeliveryNoteId: "delivery_1"
      }
    });
    expect(state.insertedReceiptLines).toHaveLength(1);
    expect(state.updatedReceipts[0].customFields.generatedReceiptId).toBe(
      "new_receipt_id"
    );
  });

  it("rejects delivery notes that already generated a receipt", async () => {
    const state: TableState = {
      receiptRows: [
        {
          id: "delivery_1",
          companyId: "company_1",
          sourceDocument: "Purchase Order",
          status: "Pending",
          customFields: {
            origin: "supplier_portal",
            generatedReceiptId: "receipt_1"
          }
        }
      ],
      receiptLineRows: [],
      sequenceRows: [],
      insertedReceipts: [],
      insertedReceiptLines: [],
      updatedReceipts: []
    };

    await expect(
      createReceiptFromSupplierDeliveryNote(createDb(state) as never, {
        deliveryNoteId: "delivery_1",
        companyId: "company_1",
        userId: "user_1"
      })
    ).rejects.toThrow("already generated");
  });
});
