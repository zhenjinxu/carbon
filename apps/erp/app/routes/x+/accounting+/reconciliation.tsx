import { requirePermissions } from "@carbon/auth/auth.server";
import {
  Badge,
  Heading,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from "@carbon/react";
import { Trans } from "@lingui/react/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { useCurrencyFormatter, useUser } from "~/hooks";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: "Reconciliation",
  to: path.to.accountingReconciliation
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const { data, error } = await client
    .from("controlReconciliation")
    .select("*")
    .eq("companyId", companyId);

  if (error) throw new Response(error.message, { status: 500 });

  return { rows: data ?? [] };
}

export default function ReconciliationRoute() {
  const { rows } = useLoaderData<typeof loader>();
  const { company } = useUser();
  const currencyFormatter = useCurrencyFormatter({
    currency: company.baseCurrencyCode
  });

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[70rem] mx-auto">
      <Heading size="h3">
        <Trans>Control Reconciliation</Trans>
      </Heading>
      <p className="text-sm text-muted-foreground">
        <Trans>
          General ledger control accounts compared with their subledgers. A
          non-zero variance needs investigation before period close.
        </Trans>
      </p>

      <Table>
        <Thead>
          <Tr>
            <Th>
              <Trans>Control</Trans>
            </Th>
            <Th>
              <Trans>GL Balance</Trans>
            </Th>
            <Th>
              <Trans>Subledger Balance</Trans>
            </Th>
            <Th>
              <Trans>Variance</Trans>
            </Th>
            <Th>
              <Trans>Status</Trans>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {rows.map((row) => {
            const variance = Number(row.variance ?? 0);
            const reconciled = Math.abs(variance) < 0.01;
            return (
              <Tr key={row.control}>
                <Td>{row.control}</Td>
                <Td>{currencyFormatter.format(Number(row.glBalance ?? 0))}</Td>
                <Td>
                  {currencyFormatter.format(Number(row.subledgerBalance ?? 0))}
                </Td>
                <Td>{currencyFormatter.format(variance)}</Td>
                <Td>
                  <Badge variant={reconciled ? "green" : "red"}>
                    {reconciled ? "Reconciled" : "Variance"}
                  </Badge>
                </Td>
              </Tr>
            );
          })}
        </Tbody>
      </Table>
    </VStack>
  );
}
