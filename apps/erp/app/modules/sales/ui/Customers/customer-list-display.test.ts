import { describe, expect, it } from "vitest";
import { getCustomerListDisplay } from "./customer-list-display";

describe("getCustomerListDisplay", () => {
  it("uses the customers view display fields for name, status, and type", () => {
    const display = getCustomerListDisplay({
      name: "客户名称-测试0924",
      customerStatusName: "Active",
      customerStatusId: "cs_active",
      customerTypeName: "系统承包商",
      customerTypeId: "ct_system"
    });

    expect(display.name).toBe("客户名称-测试0924");
    expect(display.status).toBe("Active");
    expect(display.type).toBe("系统承包商");
  });

  it("keeps compatibility with older customers view status and type aliases", () => {
    const display = getCustomerListDisplay({
      name: "客户名称-旧视图",
      status: "Lead",
      type: "饮料生产厂"
    });

    expect(display.status).toBe("Lead");
    expect(display.type).toBe("饮料生产厂");
  });
});
