import { describe, expect, it } from "vitest";
import { ensureCustomerDetailRows } from "./customer-detail-rows";

function createCustomerDetailRowsClient(errors: Record<string, unknown> = {}) {
  const calls: Array<{ table: string; payload?: unknown; options?: unknown }> =
    [];

  const client = {
    from(table: string) {
      if (table === "customer") {
        return {
          select() {
            return {
              eq() {
                return this;
              },
              async single() {
                calls.push({ table });
                return {
                  data: { id: "cust_123", companyId: "company_123" },
                  error: errors.customer ?? null
                };
              }
            };
          }
        };
      }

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

describe("ensureCustomerDetailRows", () => {
  it("creates missing customer detail rows without replacing existing rows", async () => {
    const { client, calls } = createCustomerDetailRowsClient();

    const result = await ensureCustomerDetailRows(
      client as never,
      "cust_123",
      "company_123"
    );

    expect(result.error).toBeNull();
    expect(calls).toEqual([
      { table: "customer" },
      {
        table: "customerPayment",
        payload: {
          customerId: "cust_123",
          invoiceCustomerId: "cust_123",
          companyId: "company_123"
        },
        options: { onConflict: "customerId", ignoreDuplicates: true }
      },
      {
        table: "customerShipping",
        payload: {
          customerId: "cust_123",
          shippingCustomerId: "cust_123",
          companyId: "company_123"
        },
        options: { onConflict: "customerId", ignoreDuplicates: true }
      },
      {
        table: "customerTax",
        payload: { customerId: "cust_123", companyId: "company_123" },
        options: { onConflict: "customerId", ignoreDuplicates: true }
      }
    ]);
  });

  it("returns the first detail-row error", async () => {
    const paymentError = { message: "payment insert failed" };
    const { client } = createCustomerDetailRowsClient({
      customerPayment: paymentError
    });

    const result = await ensureCustomerDetailRows(
      client as never,
      "cust_123",
      "company_123"
    );

    expect(result).toEqual({ data: null, error: paymentError });
  });
});
