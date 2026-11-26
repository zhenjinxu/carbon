import * as XLSX from "xlsx";

export type DeliveryNoteHeader = {
  externalDocumentId: string;
  contractNumber: string;
  receivingDepartment: string;
  receiverContactName: string;
  receiverContactPhone: string;
  senderContactName: string;
  senderContactPhone: string;
  shippingMethod: string;
  deliveryDate: string;
  remark: string;
};

export type DeliveryNoteImportRow = {
  row: number;
  purchaseOrderId: string;
  itemReadableId: string;
  quantity: number;
  unitText: string;
  storageUnitName: string;
  header: DeliveryNoteHeader;
};

export const EMPTY_DELIVERY_NOTE_HEADER: DeliveryNoteHeader = {
  externalDocumentId: "",
  contractNumber: "",
  receivingDepartment: "",
  receiverContactName: "",
  receiverContactPhone: "",
  senderContactName: "",
  senderContactPhone: "",
  shippingMethod: "",
  deliveryDate: "",
  remark: ""
};

function cellText(sheet: XLSX.WorkSheet, address: string): string {
  const cell = sheet[address];
  const value = cell?.w ?? cell?.v ?? "";
  return String(value).trim();
}

/**
 * 表单式模板：
 *   第 3~9 行为表头，第 11 行为明细表头，第 12 行起为明细。
 * 识别不到“采购订单号”标签时返回 null，交给旧的平铺格式解析。
 */
export function parseFormLayout(
  sheet: XLSX.WorkSheet
): DeliveryNoteImportRow[] | null {
  const purchaseOrderId = cellText(sheet, "C4");
  const label = cellText(sheet, "A4");
  if (!purchaseOrderId && !label.includes("采购订单号")) {
    return null;
  }

  let detailHeaderRow = 0;
  for (let row = 1; row <= 40; row++) {
    if (
      cellText(sheet, `A${row}`) === "序号" &&
      cellText(sheet, `B${row}`).includes("物料编码")
    ) {
      detailHeaderRow = row;
      break;
    }
  }
  if (!detailHeaderRow) return null;

  const header: DeliveryNoteHeader = {
    externalDocumentId: cellText(sheet, "G3"),
    contractNumber: cellText(sheet, "G4"),
    receivingDepartment: cellText(sheet, "C5"),
    receiverContactName: cellText(sheet, "C6"),
    receiverContactPhone: cellText(sheet, "G6"),
    senderContactName: cellText(sheet, "C7"),
    senderContactPhone: cellText(sheet, "G7"),
    shippingMethod: cellText(sheet, "C8"),
    deliveryDate: cellText(sheet, "G8"),
    remark: cellText(sheet, "C9")
  };

  const rows: DeliveryNoteImportRow[] = [];
  for (let row = detailHeaderRow + 1; row <= detailHeaderRow + 500; row++) {
    const itemReadableId = cellText(sheet, `B${row}`);
    const remark = cellText(sheet, `H${row}`);
    if (!itemReadableId) continue;
    if (remark.includes("示例")) continue;

    rows.push({
      row,
      purchaseOrderId,
      itemReadableId,
      quantity: Number(cellText(sheet, `F${row}`) || 0),
      unitText: cellText(sheet, `E${row}`),
      storageUnitName: cellText(sheet, `G${row}`),
      header
    });
  }
  return rows;
}

/** 旧模板：第一行表头，整表平铺。 */
export function parseFlatLayout(
  sheet: XLSX.WorkSheet
): DeliveryNoteImportRow[] {
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: true
  });

  const rows: DeliveryNoteImportRow[] = [];
  rawRows.forEach((raw, index) => {
    const rowNumber = index + 2;
    const get = (key: string) => String(raw[key] ?? "").trim();
    const remark = get("备注");
    const itemReadableId = get("物料编码");
    const purchaseOrderId = get("采购订单号");
    if (!purchaseOrderId && !itemReadableId) return;
    if (remark.includes("示例")) return;

    rows.push({
      row: rowNumber,
      purchaseOrderId,
      itemReadableId,
      quantity: Number(raw.送货数量 ?? 0),
      unitText: get("单位") || get("计量单位"),
      storageUnitName: get("库位"),
      header: {
        ...EMPTY_DELIVERY_NOTE_HEADER,
        externalDocumentId: get("送货单号")
      }
    });
  });
  return rows;
}

export function parseDeliveryNoteSheet(
  sheet: XLSX.WorkSheet
): DeliveryNoteImportRow[] {
  return parseFormLayout(sheet) ?? parseFlatLayout(sheet);
}
