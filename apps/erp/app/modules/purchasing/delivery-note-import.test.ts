import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseDeliveryNoteSheet } from "./delivery-note-import";

const templateUrl = new URL(
  "../../assets/templates/delivery-note-import.xlsx",
  import.meta.url
);

function loadTemplateSheet() {
  const workbook = XLSX.read(readFileSync(templateUrl), { type: "buffer" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error("template sheet missing");
  return sheet;
}

describe("parseDeliveryNoteSheet", () => {
  it("parses the form template header and detail rows", () => {
    const sheet = loadTemplateSheet();

    sheet.C4 = { t: "s", v: "PO000030" };
    sheet.G3 = { t: "s", v: "DN-2026-001" };
    sheet.G4 = { t: "s", v: "HT-001" };
    sheet.C5 = { t: "s", v: "生产部" };
    sheet.C6 = { t: "s", v: "张三" };
    sheet.G6 = { t: "s", v: "13800000000" };
    sheet.C8 = { t: "s", v: "自送" };
    sheet.G8 = { t: "s", v: "2026-11-04" };
    sheet.C9 = { t: "s", v: "下午到货" };

    sheet.B12 = { t: "s", v: "SUS304-PLATE-3.0" };
    sheet.E12 = { t: "s", v: "公斤" };
    sheet.F12 = { t: "n", v: 100 };
    sheet.G12 = { t: "s", v: "A-01" };
    sheet.H12 = { t: "s", v: "首件" };

    const rows = parseDeliveryNoteSheet(sheet);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      purchaseOrderId: "PO000030",
      itemReadableId: "SUS304-PLATE-3.0",
      quantity: 100,
      unitText: "公斤",
      storageUnitName: "A-01"
    });
    expect(rows[0].header).toMatchObject({
      externalDocumentId: "DN-2026-001",
      contractNumber: "HT-001",
      receivingDepartment: "生产部",
      receiverContactName: "张三",
      receiverContactPhone: "13800000000",
      shippingMethod: "自送",
      deliveryDate: "2026-11-04",
      remark: "下午到货"
    });
  });

  it("ignores the sample row in the blank template", () => {
    expect(parseDeliveryNoteSheet(loadTemplateSheet())).toHaveLength(0);
  });

  it("still parses the legacy flat layout", () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ["送货单号", "采购订单号", "物料编码", "送货数量", "单位", "备注"],
      ["DN-2", "PO000031", "ITEM-1", 5, "米", ""],
      ["DN-2", "PO000031", "ITEM-2", 2, "个", "示例行，可删除"]
    ]);

    const rows = parseDeliveryNoteSheet(sheet);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      purchaseOrderId: "PO000031",
      itemReadableId: "ITEM-1",
      quantity: 5,
      unitText: "米"
    });
    expect(rows[0].header.externalDocumentId).toBe("DN-2");
  });
});
