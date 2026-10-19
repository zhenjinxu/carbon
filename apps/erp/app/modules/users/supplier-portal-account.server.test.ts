import { describe, expect, it } from "vitest";
import {
  getSupplierPortalEmailFromPhone,
  normalizeSupplierPortalPhone
} from "./supplier-portal-account";

describe("supplier portal phone account helpers", () => {
  it("normalizes spaced mainland mobile numbers into local digits", () => {
    expect(normalizeSupplierPortalPhone("186 0210 9511")).toBe("18602109511");
    expect(getSupplierPortalEmailFromPhone("186 0210 9511")).toBe(
      "18602109511@carbon.local"
    );
  });

  it("strips a +86 country prefix for portal login emails", () => {
    expect(normalizeSupplierPortalPhone("+86 138 1001 3800")).toBe(
      "13810013800"
    );
    expect(getSupplierPortalEmailFromPhone("+86 138 1001 3800")).toBe(
      "13810013800@carbon.local"
    );
  });

  it("rejects numbers that cannot become an 11 digit mobile login", () => {
    expect(normalizeSupplierPortalPhone("021-5555-0000")).toBeNull();
    expect(getSupplierPortalEmailFromPhone("021-5555-0000")).toBeNull();
  });
});
