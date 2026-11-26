import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  annotateWholeBomWorkbook,
  buildWholeBomFailures,
  expectedWholeBomDrawingRows,
  getKaimidiExpandableEdgeRows,
  matchWholeBomDrawingFileNames,
  parseKaimidiBomWorkbook,
  parsePartsWorkbook,
  parseWholeBomWorkbook,
  wholeBomDrawingFileBaseName
} from "./parts-import";
import { u8MethodOperationId } from "./parts-import-identity.server";

function workbookBuffer(rows: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet(rows),
    "Sheet1"
  );
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

function wholeBomWorkbookBuffer(rows: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet(rows),
    "整机BOM(多级)"
  );
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

describe("parsePartsWorkbook", () => {
  it("parses the two-column Chinese parts template and trims values", () => {
    expect(
      parsePartsWorkbook(
        workbookBuffer([
          ["物料", "说明"],
          ["  P-001 ", "  Pump body "],
          ["P-002", "Valve"]
        ])
      )
    ).toEqual([
      { code: "P-001", description: "Pump body" },
      { code: "P-002", description: "Valve" }
    ]);
  });

  it("uses U8 operation id in the imported routing operation identity", () => {
    const first = u8MethodOperationId("company-1", {
      routeId: "route-1",
      opSeq: "0010",
      operationId: "operation-1"
    });
    const second = u8MethodOperationId("company-1", {
      routeId: "route-1",
      opSeq: "0010",
      operationId: "operation-2"
    });

    expect(second).not.toBe(first);
    expect(
      u8MethodOperationId("company-1", {
        routeId: "route-1",
        opSeq: "0010",
        operationId: "operation-1"
      })
    ).toBe(first);
  });
  it("rejects missing or conflicting duplicate part numbers", () => {
    expect(() =>
      parsePartsWorkbook(
        workbookBuffer([
          ["物料", "说明"],
          ["P-001", "A"],
          ["P-001", "B"]
        ])
      )
    ).toThrow(/duplicate/i);
    expect(() =>
      parsePartsWorkbook(
        workbookBuffer([
          ["编号", "说明"],
          ["P-001", "A"]
        ])
      )
    ).toThrow(/物料/);
  });
});

describe("parseKaimidiBomWorkbook", () => {
  it("parses Kaimidi levels, fields, revisions, and direct BOM edges", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "Code",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category-process"
        ],
        [
          1,
          "1",
          " ROOT ",
          " Ver01 ",
          "KMA-ROOT",
          "整机",
          "Assembly",
          1,
          1,
          "10.5",
          "自制Made"
        ],
        [
          2,
          "1.1",
          "ASM-1",
          "Ver01",
          "KMA-ASM",
          "一级组件",
          "Assembly",
          2,
          2,
          "3.2",
          "自制Made"
        ],
        [
          3,
          "1.1.1",
          "PART-1",
          "Ver02",
          "KMA-PART",
          "零件",
          "1.4301(304)",
          4,
          8,
          "0.8",
          "外购Purch"
        ]
      ])
    );

    expect(plan.rootCode).toBe("ROOT");
    expect(plan.rootCodes).toEqual(["ROOT"]);
    expect(
      plan.items.map((item) => [
        item.code,
        item.revision,
        item.kmaCode,
        item.matl,
        item.wt
      ])
    ).toEqual([
      ["ROOT", "0", "KMA-ROOT", "Assembly", "10.5"],
      ["ASM-1", "0", "KMA-ASM", "Assembly", "3.2"],
      ["PART-1", "0", "KMA-PART", "1.4301(304)", "0.8"]
    ]);
    expect(
      plan.edges.map((edge) => [edge.parentCode, edge.childCode, edge.quantity])
    ).toEqual([
      ["ROOT", "ASM-1", 2],
      ["ASM-1", "PART-1", 4]
    ]);
    expect(plan.items.find((item) => item.code === "ROOT")?.methodType).toBe(
      "Make to Order"
    );
    expect(plan.items.find((item) => item.code === "PART-1")?.methodType).toBe(
      "Purchase to Order"
    );
  });

  it("treats rows with children as make assemblies even when marked purchased", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "Code",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category-process"
        ],
        [
          1,
          "2",
          "1-0401-52000",
          "Ver01",
          "4457-0303-0001",
          "阀组",
          "Assembly",
          1,
          1,
          "8.39",
          "外购Purch"
        ],
        [
          2,
          "2.1",
          "1-0401-52100",
          "Ver01",
          "4457-0350-0001",
          "支架",
          "Welding",
          1,
          1,
          "4.55",
          "外购Purch"
        ],
        [
          3,
          "2.1.1",
          "1-0401-52101",
          "Ver01",
          "4457-0350-0101",
          "支撑板",
          "1.4301(304)",
          1,
          1,
          "4.08",
          "外购Purch"
        ]
      ])
    );

    expect(
      plan.items.map((item) => [
        item.code,
        item.replenishmentSystem,
        item.methodType
      ])
    ).toEqual([
      ["1-0401-52000", "Make", "Make to Order"],
      ["1-0401-52100", "Make", "Make to Order"],
      ["1-0401-52101", "Buy", "Purchase to Order"]
    ]);
  });

  it("supports Kaimidi workbooks with multiple top-level BOM sections", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "Code",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category-process"
        ],
        [
          1,
          "1",
          "ROOT-A",
          "Ver01",
          "KMA-A",
          "整机A",
          "Assembly",
          1,
          1,
          "10",
          "自制Made"
        ],
        [
          2,
          "1.1",
          "CHILD-A",
          "Ver01",
          "KMA-A1",
          "子件A",
          "Assembly",
          2,
          2,
          "3",
          "自制Made"
        ],
        [
          3,
          "2",
          "ROOT-B",
          "Ver01",
          "KMA-B",
          "阀组",
          "Assembly",
          1,
          1,
          "5",
          "自制Made"
        ],
        [
          4,
          "2.1",
          "CHILD-B",
          "Ver01",
          "KMA-B1",
          "子件B",
          "1.4301(304)",
          4,
          4,
          "1",
          "外购Purch"
        ],
        [
          5,
          "3",
          "ROOT-C",
          "Ver01",
          "KMA-C",
          "装拆工具",
          "Assembly",
          1,
          1,
          "2",
          "自制Made"
        ]
      ])
    );

    expect(plan.rootCode).toBe("ROOT-A");
    expect(plan.rootCodes).toEqual(["ROOT-A", "ROOT-B", "ROOT-C"]);
    expect(plan.items.map((item) => [item.code, item.rootCode])).toEqual([
      ["ROOT-A", "ROOT-A"],
      ["CHILD-A", "ROOT-A"],
      ["ROOT-B", "ROOT-B"],
      ["CHILD-B", "ROOT-B"],
      ["ROOT-C", "ROOT-C"]
    ]);
    expect(
      plan.edges.map((edge) => [edge.parentCode, edge.childCode, edge.quantity])
    ).toEqual([
      ["ROOT-A", "CHILD-A", 2],
      ["ROOT-B", "CHILD-B", 4]
    ]);
  });
  it("parses the new 图号/属性 template and classifies rows for MRP", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "图号",
          "库存数量",
          "属性",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category",
          "MatTyp",
          "MatSpe"
        ],
        [
          1,
          "1",
          "ROOT",
          2,
          "装配",
          "Ver01",
          "K-ROOT",
          "整机",
          "Assembly",
          1,
          1,
          10,
          "自制Made",
          "",
          ""
        ],
        [
          2,
          "1.1",
          "ASM-MAKE",
          2,
          "自制",
          "Ver01",
          "K-MAKE",
          "自制件",
          "Assembly",
          1,
          1,
          2,
          "自制Made",
          "",
          ""
        ],
        [
          3,
          "1.1.1",
          "LEAF-BUY",
          5,
          "标准",
          "Ver01",
          "K-STD",
          "标准件",
          "A2-70",
          4,
          4,
          0.1,
          "标准Stand",
          "",
          ""
        ],
        [
          4,
          "1.2",
          "SUB-ASM",
          2,
          "装配",
          "Ver01",
          "K-SUB",
          "子装配",
          "Assembly",
          1,
          1,
          3,
          "自制Made",
          "",
          ""
        ],
        [
          5,
          "1.2.1",
          "LEAF-OUT",
          2,
          "外协",
          "Ver01",
          "K-OUT",
          "外协件",
          "Assembly",
          1,
          1,
          5,
          "自制Made",
          "",
          ""
        ],
        [
          6,
          "1.2.1.1",
          "OUT-CHILD",
          2,
          "0",
          "Ver01",
          "K-OUT-1",
          "外协子件",
          "1.4301(304)",
          1,
          1,
          1,
          "标准Stand",
          "板B",
          "T2"
        ],
        [
          7,
          "1.2.1.1.1",
          "OUT-DEEP",
          2,
          "无需采买",
          "Ver01",
          "K-OUT-2",
          "外协孙件",
          "1.4301(304)",
          1,
          1,
          1,
          "自制Made",
          "板B",
          "T2"
        ],
        [
          8,
          "1.2.2",
          "NO-BUY",
          2,
          "无需采买",
          "Ver01",
          "K-NOBUY",
          "无需采买",
          "NBR",
          2,
          2,
          0.1,
          "标准Stand",
          "",
          ""
        ],
        [
          9,
          "1.3",
          "UNKNOWN-MAKE",
          2,
          "",
          "Ver01",
          "K-UNK-M",
          "未知自制",
          "Assembly",
          1,
          1,
          2,
          "自制Made",
          "",
          ""
        ],
        [
          10,
          "1.4",
          "UNKNOWN-BUY",
          2,
          "！",
          "Ver01",
          "K-UNK-B",
          "未知采购",
          "A2",
          3,
          3,
          0.1,
          "标准Stand",
          "",
          ""
        ]
      ])
    );

    const byCode = new Map(plan.items.map((item) => [item.code, item]));
    expect(plan.rootCode).toBe("ROOT");
    expect(plan.rootCodes).toEqual(["ROOT"]);
    expect(plan.edges.length).toBe(9);
    expect(plan.items.length).toBe(10);

    // 装配/自制 -> production
    expect(byCode.get("ROOT")?.methodType).toBe("Make to Order");
    expect(byCode.get("ASM-MAKE")?.methodType).toBe("Make to Order");
    expect(byCode.get("SUB-ASM")?.methodType).toBe("Make to Order");

    // 外协 with sub-parts must stay purchased; its descendants are no-purchase
    expect(byCode.get("LEAF-OUT")?.methodType).toBe("Purchase to Order");
    expect(byCode.get("LEAF-OUT")?.replenishmentSystem).toBe("Buy");
    expect(byCode.get("OUT-CHILD")?.mrpAttribute).toBe("无需采买");
    expect(byCode.get("OUT-CHILD")?.methodType).toBe("Purchase to Order");
    expect(byCode.get("OUT-DEEP")?.mrpAttribute).toBe("无需采买");
    expect(byCode.get("NO-BUY")?.methodType).toBe("Purchase to Order");

    // 标准 -> purchase
    expect(byCode.get("LEAF-BUY")?.methodType).toBe("Purchase to Order");

    // unknown/blank 属性 fall back to Category
    expect(byCode.get("UNKNOWN-MAKE")?.methodType).toBe("Make to Order");
    expect(byCode.get("UNKNOWN-BUY")?.methodType).toBe("Purchase to Order");

    // 库存数量 and new metadata are retained
    expect(byCode.get("ROOT")?.stockQuantity).toBe(2);
    expect(byCode.get("OUT-CHILD")?.attributes.MatTyp).toBe("板B");
    expect(byCode.get("OUT-CHILD")?.attributes.MatSpe).toBe("T2");
  });

  it("keeps the old Code/Category-process template working", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "Code",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category-process"
        ],
        [
          1,
          "1",
          "OLD-ROOT",
          "Ver01",
          "K-OLD",
          "旧整机",
          "Assembly",
          1,
          1,
          10,
          "外购Purch"
        ],
        [
          2,
          "1.1",
          "OLD-CHILD",
          "Ver01",
          "K-OLD-1",
          "旧子件",
          "1.4301(304)",
          2,
          2,
          1,
          "外购Purch"
        ]
      ])
    );

    expect(
      plan.items.find((item) => item.code === "OLD-ROOT")?.methodType
    ).toBe("Make to Order");
    expect(
      plan.items.find((item) => item.code === "OLD-CHILD")?.methodType
    ).toBe("Purchase to Order");
    expect(
      plan.items.find((item) => item.code === "OLD-ROOT")?.mrpAttribute
    ).toBeNull();
  });

  it("skips standard rows by Code while keeping imported BOM hierarchy", () => {
    const plan = parseKaimidiBomWorkbook(
      workbookBuffer([
        [
          "序号",
          "级号",
          "Code",
          "Ver",
          "KMACODE",
          "名称",
          "Matl",
          "本级数",
          "总数",
          "WT",
          "Category-process"
        ],
        [
          1,
          "1",
          "ROOT",
          "Ver01",
          "KMA-ROOT",
          "整机",
          "Assembly",
          1,
          1,
          "10",
          "自制Made"
        ],
        [
          2,
          "1.1",
          "GB／T3452.1",
          "",
          "",
          "O型圈",
          "NBR",
          2,
          2,
          "0.1",
          "外购Purch"
        ],
        [
          3,
          "1.2",
          "GB/T5783-2000",
          "",
          "",
          "螺栓",
          "A2",
          4,
          4,
          "0.1",
          "外购Purch"
        ],
        [4, "1.3", "DIN11851", "", "", "螺母", "A2", 1, 1, "0.1", "外购Purch"],
        [5, "1.4", "ISO4014", "", "", "螺栓", "A2", 1, 1, "0.1", "外购Purch"],
        [6, "1.5", "FM", "", "", "锁紧螺母", "A2", 1, 1, "0.1", "外购Purch"],
        [
          7,
          "1.6",
          "KEEP-1",
          "Ver01",
          "KMA-KEEP",
          "保留件",
          "Assembly",
          3,
          3,
          "1",
          "自制Made"
        ]
      ])
    );

    expect(plan.items.map((item) => item.code)).toEqual(["ROOT", "KEEP-1"]);
    expect(plan.skippedRows.map((row) => row.code)).toEqual([
      "GB／T3452.1",
      "GB/T5783-2000",
      "DIN11851",
      "ISO4014",
      "FM"
    ]);
    expect(
      plan.edges.map((edge) => [edge.parentCode, edge.childCode, edge.quantity])
    ).toEqual([["ROOT", "KEEP-1", 3]]);
  });
});

describe("getKaimidiExpandableEdgeRows", () => {
  it("keeps every edge in an acyclic multi-level BOM expandable", () => {
    expect(
      getKaimidiExpandableEdgeRows([
        {
          rowNumber: 2,
          parentCode: "ROOT",
          childCode: "ASSEMBLY",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 3,
          parentCode: "ASSEMBLY",
          childCode: "PART",
          quantity: 2,
          order: 1
        }
      ])
    ).toEqual(new Set([2]));
  });

  it("allows reused assemblies when they do not form a cycle", () => {
    expect(
      getKaimidiExpandableEdgeRows([
        {
          rowNumber: 2,
          parentCode: "ROOT-A",
          childCode: "SHARED-ASSEMBLY",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 5,
          parentCode: "ROOT-B",
          childCode: "SHARED-ASSEMBLY",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 6,
          parentCode: "SHARED-ASSEMBLY",
          childCode: "LEAF",
          quantity: 1,
          order: 1
        }
      ])
    ).toEqual(new Set([2, 5]));
  });

  it("rejects only self-references and edges that close a recursive cycle", () => {
    expect(
      getKaimidiExpandableEdgeRows([
        {
          rowNumber: 2,
          parentCode: "A",
          childCode: "B",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 3,
          parentCode: "B",
          childCode: "C",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 4,
          parentCode: "C",
          childCode: "A",
          quantity: 1,
          order: 1
        },
        {
          rowNumber: 5,
          parentCode: "D",
          childCode: "D",
          quantity: 1,
          order: 1
        }
      ])
    ).toEqual(new Set([2, 3]));
  });
});
describe("parseWholeBomWorkbook", () => {
  it("parses the multi-level whole-machine BOM into unique items and direct child edges", () => {
    const plan = parseWholeBomWorkbook(
      wholeBomWorkbookBuffer([
        ["1930010001 辊筒输送机 整机BOM表"],
        ["数据来源"],
        [
          "层级",
          "序号",
          "图号/ERP编码",
          "名称",
          "部件内数量",
          "整机数量",
          "材料/类别",
          "单重(kg)",
          "总重(kg)",
          "图纸类别",
          "规格/标准",
          "备注",
          "合并图页",
          "导入失败原因"
        ],
        [
          "整机",
          "",
          "1930010001",
          "辊筒输送机",
          "",
          1,
          "装配图",
          "",
          10,
          "总装图",
          "比例1:10",
          "",
          1,
          ""
        ],
        ["1", "1", "A-100", "一级装配", 2, 2, "装配图", 4, 8, "装配图"],
        ["2", "1", "B-200", "二级装配", 3, 6, "装配图", 1, 6, "装配图"],
        ["3", "1", "C-300", "零件", 4, 24, "304", 0.1, 2.4, "零件图"],
        ["3", "2", "STD-1", "标准件", 1, 6, "A2-70", 0, 0, "标准件"]
      ])
    );

    expect(plan.rootCode).toBe("1930010001");
    expect(plan.items.map((item) => item.code)).toEqual([
      "1930010001",
      "A-100",
      "B-200",
      "C-300",
      "STD-1"
    ]);
    expect(
      plan.edges.map((edge) => [edge.parentCode, edge.childCode, edge.quantity])
    ).toEqual([
      ["1930010001", "A-100", 2],
      ["A-100", "B-200", 3],
      ["B-200", "C-300", 4],
      ["B-200", "STD-1", 1]
    ]);
    expect(plan.items.find((item) => item.code === "C-300")?.methodType).toBe(
      "Make to Order"
    );
    expect(plan.items.find((item) => item.code === "STD-1")?.methodType).toBe(
      "Purchase to Order"
    );
  });

  it("rejects skipped hierarchy levels and conflicting duplicate item names", () => {
    expect(() =>
      parseWholeBomWorkbook(
        wholeBomWorkbookBuffer([
          ["层级", "图号/ERP编码", "名称", "部件内数量"],
          ["整机", "ROOT", "Root", 1],
          ["2", "CHILD", "Child", 1]
        ])
      )
    ).toThrow(/层级/);

    expect(() =>
      parseWholeBomWorkbook(
        wholeBomWorkbookBuffer([
          ["层级", "图号/ERP编码", "名称", "部件内数量"],
          ["整机", "ROOT", "Root", 1],
          ["1", "DUP", "First", 1],
          ["1", "DUP", "Second", 1]
        ])
      )
    ).toThrow(/DUP/);
  });

  it("matches uploaded PDF drawings against expected BOM drawing rows", () => {
    const plan = parseWholeBomWorkbook(
      wholeBomWorkbookBuffer([
        ["层级", "图号/ERP编码", "名称", "部件内数量", "图纸类别", "合并图页"],
        ["整机", "ROOT", "Root", 1, "总装图", 1],
        ["1", "ASM-1", "Assembly", 1, "装配图", 2],
        ["2", "PART-1", "Part", 2, "零件图", 3],
        ["2", "BUY-1", "Purchased", 4, "外购", "—"],
        ["2", "STD-1", "Standard", 8, "标准件", "—"]
      ])
    );

    expect(expectedWholeBomDrawingRows(plan).map((row) => row.code)).toEqual([
      "ROOT",
      "ASM-1",
      "PART-1"
    ]);
    expect(
      matchWholeBomDrawingFileNames(plan, [
        "ROOT.pdf",
        "PART-1.PDF",
        "OTHER-MODEL.pdf",
        "not-a-pdf.txt"
      ])
    ).toEqual({
      matched: [
        { code: "ROOT", fileName: "ROOT.pdf" },
        { code: "PART-1", fileName: "PART-1.PDF" }
      ],
      missingExpected: [
        {
          code: "ASM-1",
          name: "Assembly",
          rowNumber: 3,
          drawingCategory: "装配图",
          drawingPage: "2"
        }
      ],
      unmatched: ["OTHER-MODEL.pdf"]
    });
  });
  it("does not match longer numeric PDF names to a shorter numeric BOM code", () => {
    const plan = parseWholeBomWorkbook(
      wholeBomWorkbookBuffer([
        ["层级", "图号/ERP编码", "名称", "部件内数量", "图纸类别", "合并图页"],
        ["整机", "1930010001", "Root Machine", 1, "总装图", 1]
      ])
    );

    expect(
      matchWholeBomDrawingFileNames(plan, [
        "pdfdest01/1930010001.pdf",
        "pdfdest01/19300100010012.pdf"
      ])
    ).toEqual({
      matched: [{ code: "1930010001", fileName: "pdfdest01/1930010001.pdf" }],
      missingExpected: [],
      unmatched: ["pdfdest01/19300100010012.pdf"]
    });
  });
  it("normalizes drawing file names selected from a folder to the PDF basename", () => {
    expect(wholeBomDrawingFileBaseName("pdfdest01/1930010001.pdf")).toBe(
      "1930010001.pdf"
    );
    expect(wholeBomDrawingFileBaseName("pdfdest01\\子目录\\连接板.PDF")).toBe(
      "连接板.PDF"
    );
    expect(wholeBomDrawingFileBaseName("pdfdest01")).toBeNull();
  });
  it("matches PDF drawings selected from a folder by basename, part code, or part name", () => {
    const plan = parseWholeBomWorkbook(
      wholeBomWorkbookBuffer([
        ["层级", "图号/ERP编码", "名称", "部件内数量", "图纸类别", "合并图页"],
        ["整机", "ROOT", "Root Machine", 1, "总装图", 1],
        ["1", "ASM-1", "一级装配", 1, "装配图", 2],
        ["2", "PART-1", "连接板", 2, "零件图", 3]
      ])
    );

    expect(
      matchWholeBomDrawingFileNames(plan, [
        "1930010001图纸/ROOT.pdf",
        "1930010001图纸/一级装配.PDF",
        "1930010001图纸/子目录/PART-1 连接板.pdf"
      ])
    ).toEqual({
      matched: [
        { code: "ROOT", fileName: "1930010001图纸/ROOT.pdf" },
        { code: "ASM-1", fileName: "1930010001图纸/一级装配.PDF" },
        {
          code: "PART-1",
          fileName: "1930010001图纸/子目录/PART-1 连接板.pdf"
        }
      ],
      missingExpected: [],
      unmatched: []
    });
  });
  it("builds existing-item failure annotations and writes them to the workbook failure column", () => {
    const source = wholeBomWorkbookBuffer([
      ["title"],
      ["层级", "图号/ERP编码", "名称", "部件内数量", "导入失败原因"],
      ["整机", "ROOT", "Root", 1, ""],
      ["1", "EXISTING", "Existing", 2, ""],
      ["1", "NEW", "New", 3, ""]
    ]);
    const plan = parseWholeBomWorkbook(source);
    const failures = buildWholeBomFailures(plan, new Set(["EXISTING"]));
    const annotated = annotateWholeBomWorkbook(source, failures);
    const workbook = XLSX.read(annotated, { type: "array" });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(
      workbook.Sheets[workbook.SheetNames[0] ?? ""],
      { header: 1, raw: false, defval: "" }
    );

    expect(failures).toEqual([
      { code: "EXISTING", rowNumber: 4, reason: "物品编码已存在，已跳过创建" }
    ]);
    expect(rows[3]?.[4]).toBe("物品编码已存在，已跳过创建");
    expect(rows[4]?.[4]).toBe("");
  });
});
