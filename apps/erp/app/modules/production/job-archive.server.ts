import type { SupabaseClient } from "@supabase/supabase-js";

export type JobArchiveCheck = {
  eligible: boolean;
  blockers: string[];
};

/**
 * Soft archive eligibility. Archiving never changes the business status and
 * never moves child rows; it only hides the job from default lists and makes
 * the detail page read-only.
 */
export async function getJobArchiveCheck(
  client: SupabaseClient<any>,
  params: { jobId: string; companyId: string }
): Promise<JobArchiveCheck> {
  const job = await client
    .from("job")
    .select("id, status, archivedAt")
    .eq("id", params.jobId)
    .eq("companyId", params.companyId)
    .maybeSingle();

  if (job.error || !job.data) {
    return { eligible: false, blockers: ["Job not found"] };
  }

  const blockers: string[] = [];
  if (!["Completed", "Closed"].includes(job.data.status)) {
    blockers.push("Only Completed or Closed jobs can be archived");
  }
  if (job.data.archivedAt) {
    blockers.push("Job is already archived");
  }

  const [materials, operations, childJobs] = await Promise.all([
    client
      .from("jobMaterial")
      .select("id")
      .eq("jobId", params.jobId)
      .eq("companyId", params.companyId),
    client
      .from("jobOperation")
      .select("id")
      .eq("jobId", params.jobId)
      .eq("companyId", params.companyId),
    client
      .from("job")
      .select("id, status, customFields")
      .eq("companyId", params.companyId)
      .neq("id", params.jobId)
  ]);

  const materialIds = (materials.data ?? []).map((row: any) => row.id);
  if (materialIds.length > 0) {
    const allocations = await client
      .from("mrpAllocation")
      .select("id, status")
      .in("jobMaterialId", materialIds)
      .in("status", ["Open", "Partially Consumed"]);
    if ((allocations.data ?? []).length > 0) {
      blockers.push("Job still has open MRP allocations");
    }
  }

  const operationIds = (operations.data ?? []).map((row: any) => row.id);
  if (operationIds.length > 0) {
    const events = await client
      .from("productionEvent")
      .select("id")
      .in("jobOperationId", operationIds)
      .is("endTime", null);
    if ((events.data ?? []).length > 0) {
      blockers.push("Job still has active production events");
    }
  }

  const openChildren = (childJobs.data ?? []).filter((child: any) => {
    const parentJobId = (child.customFields as any)?.explodedFrom?.parentJobId;
    return (
      parentJobId === params.jobId &&
      !["Completed", "Closed", "Cancelled"].includes(child.status)
    );
  });
  if (openChildren.length > 0) {
    blockers.push("Job still has open child jobs");
  }

  return { eligible: blockers.length === 0, blockers };
}

export async function archiveJob(
  client: SupabaseClient<any>,
  params: { jobId: string; companyId: string; userId: string; reason?: string }
) {
  const check = await getJobArchiveCheck(client, {
    jobId: params.jobId,
    companyId: params.companyId
  });
  if (!check.eligible) {
    return { error: new Error(check.blockers.join("; ")), data: null };
  }

  return client
    .from("job")
    .update({
      archivedAt: new Date().toISOString(),
      archivedBy: params.userId,
      archiveReason: params.reason ?? "Manual",
      updatedBy: params.userId
    })
    .eq("id", params.jobId)
    .eq("companyId", params.companyId)
    .is("archivedAt", null)
    .select("id, archivedAt")
    .maybeSingle();
}

export async function unarchiveJob(
  client: SupabaseClient<any>,
  params: { jobId: string; companyId: string; userId: string }
) {
  return client
    .from("job")
    .update({
      archivedAt: null,
      archivedBy: null,
      archiveReason: null,
      updatedBy: params.userId
    })
    .eq("id", params.jobId)
    .eq("companyId", params.companyId)
    .select("id")
    .maybeSingle();
}

/**
 * Archive completed/closed jobs older than the retention window. Used by the
 * scheduled Inngest task; returns the ids that were archived.
 */
export async function archiveStaleJobs(
  client: SupabaseClient<any>,
  params: {
    companyId: string;
    userId: string;
    olderThanDays: number;
    limit?: number;
  }
) {
  const cutoff = new Date(
    Date.now() - params.olderThanDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const candidates = await client
    .from("job")
    .select("id")
    .eq("companyId", params.companyId)
    .is("archivedAt", null)
    .in("status", ["Completed", "Closed"])
    .lt("updatedAt", cutoff)
    .limit(params.limit ?? 500);

  if (candidates.error) return { error: candidates.error, archived: [] };

  const archived: string[] = [];
  for (const job of candidates.data ?? []) {
    const result = await archiveJob(client, {
      jobId: job.id,
      companyId: params.companyId,
      userId: params.userId,
      reason: "Scheduled"
    });
    if (!result.error) archived.push(job.id);
  }

  return { error: null, archived };
}
