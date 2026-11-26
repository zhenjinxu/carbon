import { requirePermissions } from "@carbon/auth/auth.server";
import {
  Heading,
  Table,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from "@carbon/react";
import { formatDate } from "@carbon/utils";
import { Trans } from "@lingui/react/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { useCurrencyFormatter, useUser } from "~/hooks";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: "Aging",
  to: path.to.accountingAging
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const [receivables, payables, grni] = await Promise.all([
    client
      .from("receivableAging")
      .select("*")
      .eq("companyId", companyId)
      .order("daysOverdue", { ascending: false })
      .limit(500),
    client
      .from("payableAging")
      .select("*")
      .eq("companyId", companyId)
      .order("daysOverdue", { ascending: false })
      .limit(500),
    client
      .from("grniAging")
      .select("*")
      .eq("companyId", companyId)
      .order("ageDays", { ascending: false })
      .limit(500)
  ]);

  const error = receivables.error ?? payables.error ?? grni.error;
  if (error) throw new Response(error.message, { status: 500 });

  return {
    receivables: receivables.data ?? [],
    payables: payables.data ?? [],
    grni: grni.data ?? []
  };
}

export default function AgingRoute() {
  const { receivables, payables, grni } = useLoaderData<typeof loader>();
  const { company } = useUser();
  const currencyFormatter = useCurrencyFormatter({
    currency: company.baseCurrencyCode
  });

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[90rem] mx-auto">
      <Heading size="h3">
        <Trans>Aging</Trans>
      </Heading>
      <Tabs defaultValue="receivables">
        <TabsList>
          <TabsTrigger value="receivables">
            <Trans>Receivables</Trans>
          </TabsTrigger>
          <TabsTrigger value="payables">
            <Trans>Payables</Trans>
          </TabsTrigger>
          <TabsTrigger value="grni">
            <Trans>GRNI</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="receivables">
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Invoice</Trans>
                </Th>
                <Th>
                  <Trans>Customer</Trans>
                </Th>
                <Th>
                  <Trans>Due</Trans>
                </Th>
                <Th>
                  <Trans>Days Overdue</Trans>
                </Th>
                <Th>
                  <Trans>Bucket</Trans>
                </Th>
                <Th>
                  <Trans>Balance</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {receivables.length === 0 ? (
                <EmptyRow columns={6} label="No open receivables." />
              ) : (
                receivables.map((row) => (
                  <Tr key={row.id}>
                    <Td>{row.invoiceId}</Td>
                    <Td>{row.customerName}</Td>
                    <Td>{row.dateDue ? formatDate(row.dateDue) : "—"}</Td>
                    <Td>{row.daysOverdue ?? "—"}</Td>
                    <Td>{row.bucket}</Td>
                    <Td>
                      {currencyFormatter.format(Number(row.balance ?? 0))}
                    </Td>
                  </Tr>
                ))
              )}
            </Tbody>
          </Table>
        </TabsContent>
        <TabsContent value="payables">
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Invoice</Trans>
                </Th>
                <Th>
                  <Trans>Supplier</Trans>
                </Th>
                <Th>
                  <Trans>Due</Trans>
                </Th>
                <Th>
                  <Trans>Days Overdue</Trans>
                </Th>
                <Th>
                  <Trans>Bucket</Trans>
                </Th>
                <Th>
                  <Trans>Balance</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {payables.length === 0 ? (
                <EmptyRow columns={6} label="No open payables." />
              ) : (
                payables.map((row) => (
                  <Tr key={row.id}>
                    <Td>{row.invoiceId}</Td>
                    <Td>{row.supplierName}</Td>
                    <Td>{row.dateDue ? formatDate(row.dateDue) : "—"}</Td>
                    <Td>{row.daysOverdue ?? "—"}</Td>
                    <Td>{row.bucket}</Td>
                    <Td>
                      {currencyFormatter.format(Number(row.balance ?? 0))}
                    </Td>
                  </Tr>
                ))
              )}
            </Tbody>
          </Table>
        </TabsContent>
        <TabsContent value="grni">
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Purchase Order</Trans>
                </Th>
                <Th>
                  <Trans>Supplier</Trans>
                </Th>
                <Th>
                  <Trans>Item</Trans>
                </Th>
                <Th>
                  <Trans>Open Quantity</Trans>
                </Th>
                <Th>
                  <Trans>Age (days)</Trans>
                </Th>
                <Th>
                  <Trans>Bucket</Trans>
                </Th>
                <Th>
                  <Trans>Amount</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {grni.length === 0 ? (
                <EmptyRow columns={7} label="No open GRNI." />
              ) : (
                grni.map((row) => (
                  <Tr key={row.purchaseOrderLineId}>
                    <Td>{row.purchaseOrderId}</Td>
                    <Td>{row.supplierName}</Td>
                    <Td>{row.itemReadableId ?? "—"}</Td>
                    <Td>{Number(row.quantityOpen ?? 0)}</Td>
                    <Td>{row.ageDays ?? "—"}</Td>
                    <Td>{row.bucket}</Td>
                    <Td>{currencyFormatter.format(Number(row.amount ?? 0))}</Td>
                  </Tr>
                ))
              )}
            </Tbody>
          </Table>
        </TabsContent>
      </Tabs>
    </VStack>
  );
}

function EmptyRow({ columns, label }: { columns: number; label: string }) {
  return (
    <Tr>
      <Td colSpan={columns}>
        <span className="text-sm text-muted-foreground">{label}</span>
      </Td>
    </Tr>
  );
}
