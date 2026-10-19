import type { Database } from "@carbon/database";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

type EnsureCustomerDetailRowsResult = {
  data: null;
  error: PostgrestError | null;
};

export async function ensureCustomerDetailRows(
  client: SupabaseClient<Database>,
  customerId: string,
  companyId: string
): Promise<EnsureCustomerDetailRowsResult> {
  const customer = await client
    .from("customer")
    .select("id, companyId")
    .eq("id", customerId)
    .eq("companyId", companyId)
    .single();

  if (customer.error || !customer.data) {
    return { data: null, error: customer.error };
  }

  const rows = [
    client.from("customerPayment").upsert(
      {
        customerId,
        invoiceCustomerId: customerId,
        companyId: customer.data.companyId
      },
      { onConflict: "customerId", ignoreDuplicates: true }
    ),
    client.from("customerShipping").upsert(
      {
        customerId,
        shippingCustomerId: customerId,
        companyId: customer.data.companyId
      },
      { onConflict: "customerId", ignoreDuplicates: true }
    ),
    client.from("customerTax").upsert(
      {
        customerId,
        companyId: customer.data.companyId
      },
      { onConflict: "customerId", ignoreDuplicates: true }
    )
  ];

  for (const row of rows) {
    const result = await row;
    if (result.error) {
      return { data: null, error: result.error };
    }
  }

  return { data: null, error: null };
}
