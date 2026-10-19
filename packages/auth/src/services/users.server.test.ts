import { describe, expect, it } from "vitest";
import { canUseLoginPortal } from "../utils/login-portal";

describe("canUseLoginPortal", () => {
  it("allows employee users into ERP and supplier users into the supplier portal", () => {
    expect(canUseLoginPortal(["employee"], "erp")).toBe(true);
    expect(canUseLoginPortal(["supplier"], "supplier")).toBe(true);
  });

  it("blocks supplier-only users from ERP and employee-only users from the supplier portal", () => {
    expect(canUseLoginPortal(["supplier"], "erp")).toBe(false);
    expect(canUseLoginPortal(["employee"], "supplier")).toBe(false);
  });

  it("allows users with both roles to use both entry points", () => {
    const roles = ["employee", "supplier"];

    expect(canUseLoginPortal(roles, "erp")).toBe(true);
    expect(canUseLoginPortal(roles, "supplier")).toBe(true);
  });
});
