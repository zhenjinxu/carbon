import { requirePermissions } from "@carbon/auth/auth.server";
import {
  Badge,
  Heading,
  HStack,
  Table,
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
import { Link, useLoaderData } from "react-router";
import { useCurrencyFormatter, useUser } from "~/hooks";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: "WIP Aging",
  to: path.to.wipAging
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const { data, error } = await client
    .from("jobWipAging")
    .select("*")
    .eq("companyId", companyId)
    .neq("wipBalance", 0)
    .order("ageDays", { ascending: false })
    .limit(500);

  if (error) {
    throw new Response(error.message, { status: 500 });
  }

  return { rows: data ?? [] };
}

export default function WipAgingRoute() {
  const { rows } = useLoaderData<typeof loader>();
  const { company } = useUser();
  const currencyFormatter = useCurrencyFormatter({
    currency: company.baseCurrencyCode
  });
  const totalWip = rows.reduce(
    (sum, row) => sum + Number(row.wipBalance ?? 0),
    0
  );

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[90rem] mx-auto">
      <HStack className="w-full justify-between">
        <Heading size="h3">
          <Trans>WIP Aging</Trans>
        </Heading>
        <span className="text-sm text-muted-foreground">
          <Trans>Total WIP</Trans>: {currencyFormatter.format(totalWip)}
        </span>
      </HStack>

      <Table>
        <Thead>
          <Tr>
            <Th>
              <Trans>Job</Trans>
            </Th>
            <Th>
              <Trans>Item</Trans>
            </Th>
            <Th>
              <Trans>Sales Order</Trans>
            </Th>
            <Th>
              <Trans>Status</Trans>
            </Th>
            <Th>
              <Trans>WIP Balance</Trans>
            </Th>
            <Th>
              <Trans>Age (days)</Trans>
            </Th>
            <Th>
              <Trans>Last Activity</Trans>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {rows.length === 0 ? (
            <Tr>
              <Td colSpan={7}>
                <span className="text-sm text-muted-foreground">
                  <Trans>No WIP balances found.</Trans>
                </span>
              </Td>
            </Tr>
          ) : (
            rows.map((row) => (
              <Tr key={row.id}>
                <Td>
                  {row.id ? (
                    <Link
                      to={path.to.job(row.id)}
                      className="underline underline-offset-4"
                    >
                      {row.jobId}
                    </Link>
                  ) : (
                    row.jobId
                  )}
                </Td>
                <Td>{row.itemReadableId ?? "—"}</Td>
                <Td>{row.salesOrderReadableId ?? "—"}</Td>
                <Td>
                  <Badge variant="secondary">{row.status}</Badge>
                </Td>
                <Td>{currencyFormatter.format(Number(row.wipBalance ?? 0))}</Td>
                <Td>{row.ageDays ?? "—"}</Td>
                <Td>
                  {row.lastPostingDate ? formatDate(row.lastPostingDate) : "—"}
                </Td>
              </Tr>
            ))
          )}
        </Tbody>
      </Table>
    </VStack>
  );
}
