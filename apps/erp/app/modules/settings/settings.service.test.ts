import { describe, expect, it } from "vitest";

function setServiceTestEnv() {
  process.env.INNGEST_SIGNING_KEY ??= "test-signing-key";
  process.env.INNGEST_EVENT_KEY ??= "test-event-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
  process.env.SUPABASE_JWT_SECRET ??= "test-jwt-secret";
  process.env.SUPABASE_DB_URL ??= "postgres://test:test@localhost:5432/test";
  process.env.SESSION_SECRET ??= "test-session-secret";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.VERCEL_URL ??= "localhost";
  process.env.SUPABASE_URL ??= "http://localhost:54321";
  process.env.SUPABASE_ANON_KEY ??= "test-anon-key";
}

async function loadSettingsService() {
  setServiceTestEnv();
  return await import("./settings.service");
}

function createSetupRowsClient(errors: Record<string, unknown> = {}) {
  const calls: Array<{
    table: string;
    payload: unknown;
    options: unknown;
  }> = [];

  const client = {
    from(table: string) {
      return {
        async upsert(payload: unknown, options: unknown) {
          calls.push({ table, payload, options });
          return { error: errors[table] ?? null };
        }
      };
    }
  };

  return { client, calls };
}

describe("ensureCompanySetupRows", () => {
  it("upserts terms and company settings for a newly created company", async () => {
    const { ensureCompanySetupRows } = await loadSettingsService();
    const { client, calls } = createSetupRowsClient();

    const result = await ensureCompanySetupRows(client as never, "company_123");

    expect(result.error).toBeNull();
    expect(calls).toEqual([
      {
        table: "terms",
        payload: { id: "company_123" },
        options: { onConflict: "id" }
      },
      {
        table: "companySettings",
        payload: { id: "company_123" },
        options: { onConflict: "id" }
      }
    ]);
  }, 15000);

  it("returns the first setup row error", async () => {
    const { ensureCompanySetupRows } = await loadSettingsService();
    const termsError = { message: "terms insert failed" };
    const { client } = createSetupRowsClient({ terms: termsError });

    const result = await ensureCompanySetupRows(client as never, "company_123");

    expect(result).toEqual({ data: null, error: termsError });
  }, 15000);
});
