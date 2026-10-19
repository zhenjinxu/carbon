import { redirect } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config/env", () => ({
  CarbonEdition: "Self-Hosted",
  REFRESH_ACCESS_TOKEN_THRESHOLD: 60,
  STRIPE_BYPASS_COMPANY_IDS: "",
  VERCEL_URL: "http://localhost:3000",
  DOMAIN: "localhost",
  SESSION_KEY: "auth-session",
  SESSION_MAX_AGE: 604800,
  SESSION_SECRET: "test-secret"
}));

vi.mock("../lib/supabase", () => ({
  getCarbon: vi.fn(() => ({ client: "user" }))
}));

vi.mock("../lib/supabase/client", () => ({
  getCarbonAPIKeyClient: vi.fn(() => ({ client: "api-key" }))
}));

vi.mock("../lib/supabase/client.server", () => ({
  getCarbonServiceRole: vi.fn(() => ({ serviceRole: true }))
}));

vi.mock("@carbon/database/ratelimit", () => ({
  checkApiKeyRateLimit: vi.fn()
}));

vi.mock("./session.server", () => ({
  requireAuthSession: vi.fn(),
  destroyAuthSession: vi.fn(async () => redirect("/login")),
  flash: vi.fn(async () => ({ headers: { "Set-Cookie": "flash=1" } }))
}));

vi.mock("./users", () => ({
  getCompaniesForUser: vi.fn()
}));

vi.mock("./users.server", () => ({
  getUserClaims: vi.fn()
}));

const { requirePermissions } = await import("./auth.server");
const { requireAuthSession, destroyAuthSession, flash } = await import(
  "./session.server"
);
const { getUserClaims } = await import("./users.server");

const originalPortalMode = process.env.CARBON_PORTAL_MODE;

function makeRequest() {
  return new Request("http://localhost:3002/supplier/deliveries");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuthSession).mockResolvedValue({
    accessToken: "access-token",
    refreshToken: "refresh-token",
    userId: "user_1",
    companyId: "company_1",
    companyGroupId: "group_1",
    email: "user@example.com",
    expiresIn: 3600,
    expiresAt: Math.floor(Date.now() / 1000) + 3600
  });
  vi.mocked(getUserClaims).mockResolvedValue({
    role: "employee",
    permissions: {}
  });
});

afterEach(() => {
  if (originalPortalMode === undefined) {
    delete process.env.CARBON_PORTAL_MODE;
  } else {
    process.env.CARBON_PORTAL_MODE = originalPortalMode;
  }
});

describe("requirePermissions supplier portal redirects", () => {
  it("clears a non-supplier session instead of redirecting supplier portal users into ERP", async () => {
    process.env.CARBON_PORTAL_MODE = "supplier";

    let response: Response | undefined;
    try {
      await requirePermissions(makeRequest(), { role: "supplier" });
    } catch (error) {
      response = error as Response;
    }

    expect(response?.status).toBe(302);
    expect(response?.headers.get("Location")).toBe("/login");
    expect(destroyAuthSession).toHaveBeenCalledOnce();
    expect(flash).not.toHaveBeenCalled();
  });

  it("keeps the existing ERP access-denied redirect outside supplier portal mode", async () => {
    delete process.env.CARBON_PORTAL_MODE;

    let response: Response | undefined;
    try {
      await requirePermissions(makeRequest(), { role: "supplier" });
    } catch (error) {
      response = error as Response;
    }

    expect(response?.status).toBe(302);
    expect(response?.headers.get("Location")).toBe("/x");
    expect(flash).toHaveBeenCalledOnce();
    expect(destroyAuthSession).not.toHaveBeenCalled();
  });
});
