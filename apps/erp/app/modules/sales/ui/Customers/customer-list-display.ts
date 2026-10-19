export function getCustomerListDisplay(customer: {
  name?: string | null;
  status?: string | null;
  type?: string | null;
  customerStatusId?: string | null;
  customerTypeId?: string | null;
  customerStatusName?: string | null;
  customerTypeName?: string | null;
}) {
  const viewFields = customer as Record<string, unknown>;
  const customerStatusName =
    typeof viewFields.customerStatusName === "string"
      ? viewFields.customerStatusName
      : null;
  const customerTypeName =
    typeof viewFields.customerTypeName === "string"
      ? viewFields.customerTypeName
      : null;

  return {
    name: customer.name ?? "",
    status: customer.status ?? customerStatusName ?? "",
    type: customer.type ?? customerTypeName ?? ""
  };
}
