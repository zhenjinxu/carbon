import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useLoaderData } from "react-router";
import {
  createOpeningBalanceJournal,
  getAccountingCutoverDate,
  getAccountingPeriodCloseStatus,
  getAccountingPeriods,
  getOrCreateAccountingPeriod,
  setAccountingPeriodCloseState,
  updateAccountingCutoverDate
} from "~/modules/accounting";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`Period Close`,
  to: path.to.accountingPeriodClose
};

const statusVariant = {
  Open: "green",
  Locked: "yellow",
  Closed: "secondary"
} as const;

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const [periods, cutover] = await Promise.all([
    getAccountingPeriods(client, companyId),
    getAccountingCutoverDate(client, companyId)
  ]);

  if (periods.error) {
    throw redirect(
      path.to.accounting,
      await flash(
        request,
        error(periods.error, "Failed to load accounting periods")
      )
    );
  }

  return {
    periods: periods.data ?? [],
    cutoverDate: cutover.data?.accountingCutoverDate ?? null
  };
}

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "accounting"
  });

  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "cutover") {
    const raw = String(formData.get("cutoverDate") ?? "").trim();
    if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw redirect(
        path.to.accountingPeriodClose,
        await flash(request, error(null, "Cutover date must be a valid date"))
      );
    }

    const result = await updateAccountingCutoverDate(getCarbonServiceRole(), {
      companyId,
      cutoverDate: raw || null
    });
    if (result.error) {
      throw redirect(
        path.to.accountingPeriodClose,
        await flash(
          request,
          error(result.error, "Failed to update accounting cutover date")
        )
      );
    }

    throw redirect(
      path.to.accountingPeriodClose,
      await flash(request, success("Accounting cutover date updated"))
    );
  }

  if (intent === "opening-balance") {
    const cutover = await getAccountingCutoverDate(client, companyId);
    if (cutover.error || !cutover.data?.accountingCutoverDate) {
      throw redirect(
        path.to.accountingPeriodClose,
        await flash(
          request,
          error(null, "Set the accounting cutover date first")
        )
      );
    }

    const journal = await createOpeningBalanceJournal(client, {
      companyId,
      userId,
      cutoverDate: cutover.data.accountingCutoverDate
    });

    if (journal.error || !journal.data) {
      throw redirect(
        path.to.accountingPeriodClose,
        await flash(
          request,
          error(
            journal.error ?? new Error("Failed to create opening balance"),
            "Failed to create opening balance journal"
          )
        )
      );
    }

    throw redirect(
      path.to.accountingJournals,
      await flash(request, success("Opening balance journal created"))
    );
  }

  if (intent === "create-current") {
    const result = await getOrCreateAccountingPeriod(
      client,
      companyId,
      new Date().toISOString().slice(0, 10)
    );
    if (result.error) {
      throw redirect(
        path.to.accountingPeriodClose,
        await flash(
          request,
          error(new Error(result.error.message), "Failed to create period")
        )
      );
    }
    throw redirect(
      path.to.accountingPeriodClose,
      await flash(request, success("Current accounting period created"))
    );
  }

  const periodId = String(formData.get("periodId") ?? "");
  const periodAction = String(formData.get("periodAction") ?? "");

  if (
    !periodId ||
    !["lock", "unlock", "close", "reopen"].includes(periodAction)
  ) {
    throw redirect(
      path.to.accountingPeriodClose,
      await flash(request, error(null, "Invalid period action"))
    );
  }

  const result = await setAccountingPeriodCloseState(client, {
    companyId,
    periodId,
    action: periodAction as "lock" | "unlock" | "close" | "reopen",
    userId
  });

  if (result.error) {
    throw redirect(
      path.to.accountingPeriodClose,
      await flash(
        request,
        error(new Error(result.error.message), "Failed to update period")
      )
    );
  }

  throw redirect(
    path.to.accountingPeriodClose,
    await flash(request, success("Accounting period updated"))
  );
}

export default function AccountingPeriodCloseRoute() {
  const { periods, cutoverDate } = useLoaderData<typeof loader>();

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[80rem] mx-auto">
      <HStack className="w-full justify-between">
        <Heading size="h3">
          <Trans>Period Close</Trans>
        </Heading>
        <Form method="post">
          <input type="hidden" name="intent" value="create-current" />
          <Button type="submit" variant="secondary">
            <Trans>Create Current Period</Trans>
          </Button>
        </Form>
      </HStack>

      <Card>
        <CardHeader>
          <CardTitle>
            <Trans>Accounting Cutover</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Form method="post" className="flex items-end gap-3">
            <input type="hidden" name="intent" value="cutover" />
            <input
              name="cutoverDate"
              aria-label="Cutover date"
              type="text"
              placeholder="YYYY-MM-DD"
              defaultValue={cutoverDate ?? ""}
              className="h-10 rounded-md border border-input bg-transparent px-3 text-sm"
            />
            <Button type="submit" variant="primary">
              <Trans>Save Cutover Date</Trans>
            </Button>
          </Form>
          <p className="text-xs text-muted-foreground mt-2">
            <Trans>
              Posted journals before this date are rejected. Leave blank to
              disable the cutover guard.
            </Trans>
          </p>
          {cutoverDate && (
            <Form method="post" className="mt-3">
              <input type="hidden" name="intent" value="opening-balance" />
              <Button type="submit" variant="secondary">
                <Trans>Create Opening Balance Journal</Trans>
              </Button>
            </Form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <Trans>Accounting Periods</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Period</Trans>
                </Th>
                <Th>
                  <Trans>Start</Trans>
                </Th>
                <Th>结束</Th>
                <Th>
                  <Trans>Status</Trans>
                </Th>
                <Th>
                  <Trans>Actions</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {periods.length === 0 ? (
                <Tr>
                  <Td colSpan={5}>
                    <span className="text-sm text-muted-foreground">
                      <Trans>No accounting periods found.</Trans>
                    </span>
                  </Td>
                </Tr>
              ) : (
                periods.map((period) => {
                  const status = getAccountingPeriodCloseStatus(period);
                  return (
                    <Tr key={period.id}>
                      <Td>{period.id}</Td>
                      <Td>{formatDate(period.startDate)}</Td>
                      <Td>{formatDate(period.endDate)}</Td>
                      <Td>
                        <Badge variant={statusVariant[status]}>{status}</Badge>
                      </Td>
                      <Td>
                        <HStack spacing={2}>
                          {status === "Open" && (
                            <PeriodAction
                              periodId={period.id}
                              action="lock"
                              label="锁定"
                            />
                          )}
                          {status === "Locked" && (
                            <>
                              <PeriodAction
                                periodId={period.id}
                                action="unlock"
                                label="解锁"
                                variant="secondary"
                              />
                              <PeriodAction
                                periodId={period.id}
                                action="close"
                                label="关闭"
                                variant="destructive"
                              />
                            </>
                          )}
                          {status === "Closed" && (
                            <PeriodAction
                              periodId={period.id}
                              action="reopen"
                              label="反关闭"
                              variant="secondary"
                            />
                          )}
                        </HStack>
                      </Td>
                    </Tr>
                  );
                })
              )}
            </Tbody>
          </Table>
        </CardContent>
      </Card>
    </VStack>
  );
}

function PeriodAction({
  periodId,
  action,
  label,
  variant = "primary"
}: {
  periodId: string;
  action: "lock" | "unlock" | "close" | "reopen";
  label: string;
  variant?: "primary" | "secondary" | "destructive";
}) {
  return (
    <Form method="post">
      <input type="hidden" name="periodId" value={periodId} />
      <input type="hidden" name="periodAction" value={action} />
      <Button type="submit" size="sm" variant={variant}>
        {label}
      </Button>
    </Form>
  );
}
