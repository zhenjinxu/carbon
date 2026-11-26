import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import {
  Badge,
  Button,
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
import { Form, Link, Outlet, redirect, useLoaderData } from "react-router";
import { usePermissions } from "~/hooks";
import {
  getJobRevenueProfiles,
  getJobsForRevenueRecognition,
  lockJobRevenueProfile,
  upsertJobRevenueProfile
} from "~/modules/accounting";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

const methods = ["Percentage of Completion", "Completed Contract"] as const;

const methodLabels: Record<(typeof methods)[number], string> = {
  "Percentage of Completion": "完工百分比（成本法）",
  "Completed Contract": "完工确认"
};

export const handle: Handle = {
  breadcrumb: msg`Revenue Recognition`,
  to: path.to.revenueRecognition
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "accounting",
    role: "employee"
  });

  const [jobs, profiles] = await Promise.all([
    getJobsForRevenueRecognition(client, companyId),
    getJobRevenueProfiles(client, companyId)
  ]);

  if (jobs.error) {
    throw redirect(
      path.to.accounting,
      await flash(request, error(jobs.error, "Failed to load jobs"))
    );
  }

  const profileByJobId = new Map(
    (profiles.data ?? []).map((profile) => [profile.jobId, profile])
  );

  return {
    jobs: (jobs.data ?? []).filter((job) => job.salesOrderReadableId),
    profiles: Object.fromEntries(profileByJobId)
  };
}

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "accounting"
  });

  const formData = await request.formData();
  const intent = formData.get("intent");
  const jobId = String(formData.get("jobId") ?? "");

  if (!jobId) {
    throw redirect(
      path.to.revenueRecognition,
      await flash(request, error(null, "Job is required"))
    );
  }

  if (intent === "lock") {
    const result = await lockJobRevenueProfile(client, {
      companyId,
      jobId,
      userId
    });
    if (result.error || !result.data) {
      throw redirect(
        path.to.revenueRecognition,
        await flash(
          request,
          error(
            result.error ?? new Error("Method is already locked"),
            "Failed to lock revenue recognition method"
          )
        )
      );
    }
    throw redirect(
      path.to.revenueRecognition,
      await flash(request, success("Revenue recognition method locked"))
    );
  }

  const method = String(formData.get("method") ?? "");
  if (!methods.includes(method as (typeof methods)[number])) {
    throw redirect(
      path.to.revenueRecognition,
      await flash(request, error(null, "Invalid revenue recognition method"))
    );
  }

  const result = await upsertJobRevenueProfile(client, {
    companyId,
    jobId,
    method: method as (typeof methods)[number],
    userId
  });

  if (result.error) {
    throw redirect(
      path.to.revenueRecognition,
      await flash(
        request,
        error(new Error(result.error.message), "Failed to save method")
      )
    );
  }

  throw redirect(
    path.to.revenueRecognition,
    await flash(request, success("Revenue recognition method saved"))
  );
}

export default function RevenueRecognitionRoute() {
  const { jobs, profiles } = useLoaderData<typeof loader>();
  const permissions = usePermissions();
  const canUpdate = permissions.can("update", "accounting");

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[90rem] mx-auto">
      <HStack className="w-full justify-between">
        <Heading size="h3">
          <Trans>Revenue Recognition</Trans>
        </Heading>
        <Button asChild variant="primary">
          <Link to={path.to.revenueRecognitionRun}>
            <Trans>Open Recognition Run</Trans>
          </Link>
        </Button>
      </HStack>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Choose a method per project/job before revenue is recognized. Lock the
          method when the first recognition is posted; later changes require an
          approved accounting change.
        </Trans>
      </p>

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
              <Trans>Method</Trans>
            </Th>
            <Th>
              <Trans>Status</Trans>
            </Th>
            <Th>
              <Trans>Actions</Trans>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {jobs.length === 0 ? (
            <Tr>
              <Td colSpan={6}>
                <span className="text-sm text-muted-foreground">
                  <Trans>No sales-order jobs found.</Trans>
                </span>
              </Td>
            </Tr>
          ) : (
            jobs.map((job) => {
              const profile = profiles[job.id ?? ""];
              const locked = Boolean(profile?.lockedAt);
              return (
                <Tr key={job.id}>
                  <Td>{job.jobId}</Td>
                  <Td>{job.itemReadableIdWithRevision ?? "—"}</Td>
                  <Td>{job.salesOrderReadableId ?? "—"}</Td>
                  <Td>
                    <Form method="post" className="flex items-center gap-2">
                      <input type="hidden" name="jobId" value={job.id ?? ""} />
                      <input type="hidden" name="intent" value="method" />
                      <select
                        name="method"
                        defaultValue={profile?.method ?? ""}
                        disabled={!canUpdate || locked}
                        className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                      >
                        <option value="" disabled>
                          Select method
                        </option>
                        {methods.map((method) => (
                          <option key={method} value={method}>
                            {methodLabels[method]}
                          </option>
                        ))}
                      </select>
                      {!locked && canUpdate && (
                        <Button type="submit" size="sm" variant="secondary">
                          <Trans>Save</Trans>
                        </Button>
                      )}
                    </Form>
                  </Td>
                  <Td>
                    {locked ? (
                      <Badge variant="yellow">
                        <Trans>Locked</Trans>
                      </Badge>
                    ) : profile ? (
                      <Badge variant="green">
                        <Trans>Open</Trans>
                      </Badge>
                    ) : (
                      <Badge variant="secondary">
                        <Trans>Not set</Trans>
                      </Badge>
                    )}
                  </Td>
                  <Td>
                    {profile && !locked && canUpdate && (
                      <Form method="post">
                        <input
                          type="hidden"
                          name="jobId"
                          value={job.id ?? ""}
                        />
                        <input type="hidden" name="intent" value="lock" />
                        <Button type="submit" size="sm" variant="destructive">
                          <Trans>Lock Method</Trans>
                        </Button>
                      </Form>
                    )}
                  </Td>
                </Tr>
              );
            })
          )}
        </Tbody>
      </Table>
      <Outlet />
    </VStack>
  );
}
