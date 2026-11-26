import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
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
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useLoaderData } from "react-router";
import {
  getAccountingPeriods,
  getDefaultAccounts,
  getJobRevenueProfiles,
  getJobsForRevenueRecognition,
  getLatestPostedRevenueRecognition,
  getRevenueRecognitionRun,
  getRevenueRecognitionRuns,
  lockJobRevenueProfile,
  upsertRevenueRecognition
} from "~/modules/accounting";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`Revenue Recognition`
};

const methodLabels: Record<string, string> = {
  "Percentage of Completion": "完工百分比（成本法）",
  "Completed Contract": "完工确认"
};

function numberFromForm(formData: FormData, key: string, label: string) {
  const value = Number(formData.get(key) ?? 0);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative number`);
  }
  return value;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const url = new URL(request.url);
  const selectedJobId = url.searchParams.get("jobId");
  const selectedPeriodId = url.searchParams.get("periodId");

  const [jobs, profiles, periods, defaults, runs] = await Promise.all([
    getJobsForRevenueRecognition(client, companyId),
    getJobRevenueProfiles(client, companyId),
    getAccountingPeriods(client, companyId, 24),
    getDefaultAccounts(client, companyId),
    getRevenueRecognitionRuns(client, companyId)
  ]);

  if (jobs.error || periods.error || defaults.error || runs.error) {
    throw redirect(
      path.to.revenueRecognition,
      await flash(request, error(jobs.error, "Failed to load recognition data"))
    );
  }

  const profileByJobId = new Map(
    (profiles.data ?? []).map((profile) => [profile.jobId, profile])
  );
  const availableJobs = (jobs.data ?? []).filter(
    (job) => job.id && job.salesOrderReadableId && profileByJobId.has(job.id)
  );
  const openPeriods = (periods.data ?? []).filter(
    (period) => !period.closedAt && !period.lockedAt
  );

  return {
    jobs: availableJobs,
    periods: openPeriods,
    defaults: defaults.data,
    runs: runs.data ?? [],
    profiles: Object.fromEntries(profileByJobId),
    selectedJobId: selectedJobId ?? availableJobs[0]?.id ?? null,
    selectedPeriodId: selectedPeriodId ?? openPeriods[0]?.id ?? null
  };
}

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "accounting"
  });

  const formData = await request.formData();
  const jobId = String(formData.get("jobId") ?? "");
  const accountingPeriodId = String(formData.get("accountingPeriodId") ?? "");
  const recognitionDate = String(formData.get("recognitionDate") ?? "");
  const returnUrl = `${path.to.revenueRecognitionRun}?jobId=${encodeURIComponent(jobId)}&periodId=${encodeURIComponent(accountingPeriodId)}`;

  if (!jobId || !accountingPeriodId || !recognitionDate) {
    throw redirect(
      returnUrl,
      await flash(request, error(null, "Job, period and date are required"))
    );
  }

  const [profile, existing] = await Promise.all([
    client
      .from("jobRevenueProfile")
      .select("method, lockedAt")
      .eq("companyId", companyId)
      .eq("jobId", jobId)
      .maybeSingle(),
    getRevenueRecognitionRun(client, companyId, jobId, accountingPeriodId)
  ]);

  if (profile.error || !profile.data) {
    throw redirect(
      returnUrl,
      await flash(
        request,
        error(null, "Set a revenue recognition method first")
      )
    );
  }
  if (existing.data?.status === "Posted") {
    throw redirect(
      returnUrl,
      await flash(request, error(null, "This period is already posted"))
    );
  }

  try {
    const contractValue = numberFromForm(
      formData,
      "contractValue",
      "Contract value"
    );
    const estimatedTotalCost = numberFromForm(
      formData,
      "estimatedTotalCost",
      "Estimated total cost"
    );
    const cumulativeActualCost = numberFromForm(
      formData,
      "cumulativeActualCost",
      "Cumulative actual cost"
    );
    const billedToDate = numberFromForm(
      formData,
      "billedToDate",
      "Billed to date"
    );
    const isComplete = formData.get("isComplete") === "on";
    const prior = await getLatestPostedRevenueRecognition(
      client,
      companyId,
      jobId,
      recognitionDate
    );

    if (prior.error) throw new Error("Failed to load prior recognition");

    const method = profile.data.method;
    const priorRevenue = Number(prior.data?.revenueRecognizedToDate ?? 0);
    const priorCogs = Number(prior.data?.cogsRecognizedToDate ?? 0);

    const percentComplete =
      method === "Completed Contract"
        ? isComplete
          ? 100
          : 0
        : estimatedTotalCost > 0
          ? Math.min((cumulativeActualCost / estimatedTotalCost) * 100, 100)
          : 0;

    const revenueRecognizedToDate =
      method === "Completed Contract"
        ? isComplete
          ? contractValue
          : priorRevenue
        : (contractValue * percentComplete) / 100;
    const cogsRecognizedToDate =
      method === "Completed Contract"
        ? isComplete
          ? cumulativeActualCost
          : priorCogs
        : cumulativeActualCost;

    const revenueThisPeriod = revenueRecognizedToDate - priorRevenue;
    const cogsThisPeriod = cogsRecognizedToDate - priorCogs;
    const contractAsset = Math.max(revenueRecognizedToDate - billedToDate, 0);
    const contractLiability = Math.max(
      billedToDate - revenueRecognizedToDate,
      0
    );

    const values = {
      companyId,
      jobId,
      accountingPeriodId,
      recognitionDate,
      method,
      contractValue,
      estimatedTotalCost,
      cumulativeActualCost,
      percentComplete,
      revenueRecognizedToDate,
      cogsRecognizedToDate,
      revenueThisPeriod,
      cogsThisPeriod,
      billedToDate,
      contractAsset,
      contractLiability,
      isComplete,
      notes: String(formData.get("notes") ?? "") || null,
      createdBy: userId,
      updatedBy: userId
    };

    const saved = await upsertRevenueRecognition(client, values);
    if (saved.error) throw new Error(saved.error.message);

    // Phase 1: the first recognition record is the confirmation point. Lock
    // the method so later edits cannot silently change the accounting policy.
    if (!profile.data.lockedAt) {
      await lockJobRevenueProfile(client, { companyId, jobId, userId });
    }
  } catch (err) {
    throw redirect(
      returnUrl,
      await flash(
        request,
        error(
          err instanceof Error ? err : new Error("Failed to save recognition"),
          "Failed to save recognition"
        )
      )
    );
  }

  throw redirect(
    returnUrl,
    await flash(request, success("Revenue recognition saved as draft"))
  );
}

export default function RevenueRecognitionRunRoute() {
  const {
    jobs,
    periods,
    defaults,
    runs,
    profiles,
    selectedJobId,
    selectedPeriodId
  } = useLoaderData<typeof loader>();
  const selectedProfile = selectedJobId
    ? profiles[selectedJobId as keyof typeof profiles]
    : undefined;
  const selectedRun = runs.find(
    (run) =>
      run.jobId === selectedJobId && run.accountingPeriodId === selectedPeriodId
  );

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[90rem] mx-auto">
      <HStack className="w-full justify-between">
        <Heading size="h3">
          <Trans>Revenue Recognition Run</Trans>
        </Heading>
      </HStack>

      <Card>
        <CardHeader>
          <CardTitle>
            <Trans>Select Project and Period</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Form method="get" className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="block mb-1 text-muted-foreground">
                <Trans>Job</Trans>
              </span>
              <select
                name="jobId"
                defaultValue={selectedJobId ?? ""}
                className="h-10 min-w-64 rounded-md border border-input bg-transparent px-3 text-sm"
              >
                {jobs.map((job) => (
                  <option key={job.id} value={job.id ?? ""}>
                    {job.jobId} — {job.itemReadableIdWithRevision}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="block mb-1 text-muted-foreground">
                <Trans>Period</Trans>
              </span>
              <select
                name="periodId"
                defaultValue={selectedPeriodId ?? ""}
                className="h-10 min-w-48 rounded-md border border-input bg-transparent px-3 text-sm"
              >
                {periods.map((period) => (
                  <option key={period.id} value={period.id}>
                    {period.startDate} → {period.endDate}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" variant="secondary">
              <Trans>Load</Trans>
            </Button>
          </Form>
          {selectedJobId && selectedProfile && (
            <p className="mt-3 text-sm text-muted-foreground">
              <Trans>Method</Trans>:{" "}
              {methodLabels[selectedProfile.method] ?? selectedProfile.method}
              {selectedProfile.lockedAt
                ? " · Locked"
                : " · Open until first posting"}
            </p>
          )}
          {(!defaults?.contractAssetAccountId ||
            !defaults?.customerPrepaymentAccountId) && (
            <p className="mt-2 text-sm text-destructive">
              <Trans>
                Configure Contract Asset and Customer Prepayments / Contract
                Liability default accounts before posting.
              </Trans>
            </p>
          )}
        </CardContent>
      </Card>

      {selectedJobId && selectedPeriodId && (
        <Card>
          <CardHeader>
            <CardTitle>
              <Trans>Recognition Inputs</Trans>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Form
              method="post"
              className="grid grid-cols-1 gap-4 md:grid-cols-3"
            >
              <input type="hidden" name="jobId" value={selectedJobId} />
              <input
                type="hidden"
                name="accountingPeriodId"
                value={selectedPeriodId}
              />
              <label className="text-sm">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Recognition Date</Trans>
                </span>
                <input
                  type="date"
                  name="recognitionDate"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Contract Value</Trans>
                </span>
                <input
                  type="number"
                  step="0.01"
                  name="contractValue"
                  defaultValue={selectedRun?.contractValue ?? 0}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Estimated Total Cost</Trans>
                </span>
                <input
                  type="number"
                  step="0.01"
                  name="estimatedTotalCost"
                  defaultValue={selectedRun?.estimatedTotalCost ?? 0}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Cumulative Actual Cost</Trans>
                </span>
                <input
                  type="number"
                  step="0.01"
                  name="cumulativeActualCost"
                  defaultValue={selectedRun?.cumulativeActualCost ?? 0}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Billed to Date</Trans>
                </span>
                <input
                  type="number"
                  step="0.01"
                  name="billedToDate"
                  defaultValue={selectedRun?.billedToDate ?? 0}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isComplete" />
                <Trans>Completed Contract: project is complete</Trans>
              </label>
              <label className="text-sm md:col-span-3">
                <span className="block mb-1 text-muted-foreground">
                  <Trans>Notes</Trans>
                </span>
                <input
                  type="text"
                  name="notes"
                  defaultValue={selectedRun?.notes ?? ""}
                  className="h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                />
              </label>
              <div className="flex flex-col gap-2 md:col-span-3">
                <Button
                  type="submit"
                  name="intent"
                  value="draft"
                  variant="primary"
                >
                  <Trans>Save Draft</Trans>
                </Button>
                <p className="text-xs text-muted-foreground">
                  <Trans>
                    Phase 1 records the calculation here. Post the revenue and
                    COGS journal in Journal Entries, reconcile contract
                    assets/liabilities, then lock the method above.
                  </Trans>
                </p>
              </div>
            </Form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <Trans>Recognition History</Trans>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Job</Trans>
                </Th>
                <Th>
                  <Trans>Date</Trans>
                </Th>
                <Th>
                  <Trans>Method</Trans>
                </Th>
                <Th>
                  <Trans>Revenue</Trans>
                </Th>
                <Th>
                  <Trans>COGS</Trans>
                </Th>
                <Th>
                  <Trans>Status</Trans>
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {runs.length === 0 ? (
                <Tr>
                  <Td colSpan={6}>
                    <span className="text-sm text-muted-foreground">
                      <Trans>No recognition runs yet.</Trans>
                    </span>
                  </Td>
                </Tr>
              ) : (
                runs.map((run) => (
                  <Tr key={run.id}>
                    <Td>{run.jobId}</Td>
                    <Td>{run.recognitionDate}</Td>
                    <Td>{methodLabels[run.method] ?? run.method}</Td>
                    <Td>{Number(run.revenueThisPeriod).toFixed(2)}</Td>
                    <Td>{Number(run.cogsThisPeriod).toFixed(2)}</Td>
                    <Td>
                      <Badge
                        variant={run.status === "Posted" ? "green" : "yellow"}
                      >
                        {run.status}
                      </Badge>
                    </Td>
                  </Tr>
                ))
              )}
            </Tbody>
          </Table>
        </CardContent>
      </Card>
    </VStack>
  );
}
