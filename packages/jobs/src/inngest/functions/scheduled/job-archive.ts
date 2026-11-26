import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { inngest } from "../../client";

const DEFAULT_RETENTION_DAYS = 30;
const BATCH_LIMIT = 500;

/**
 * Soft-archive completed/closed jobs after the retention window.
 *
 * Business status is left untouched (Completed/Closed). Archiving only sets
 * archivedAt, which hides the job from default lists and marks it read-only.
 * A job is skipped when it still has open MRP allocations, active production
 * events, or open child jobs.
 */
export const jobArchiveFunction = inngest.createFunction(
  { id: "job-soft-archive", retries: 2 },
  { cron: "0 3 * * *" },
  async ({ step }) => {
    const serviceRole = getCarbonServiceRole();
    const retentionDays = Number(
      process.env.JOB_ARCHIVE_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS
    );
    const cutoff = new Date(
      Date.now() - retentionDays * 24 * 60 * 60 * 1000
    ).toISOString();

    const { data: companies, error: companiesError } = await serviceRole
      .from("companySettings")
      .select("id");

    if (companiesError) {
      console.error("job-archive: failed to list companies", companiesError);
      return { archived: 0 };
    }

    let archivedCount = 0;

    for (const company of companies ?? []) {
      const candidates = await serviceRole
        .from("job")
        .select("id")
        .eq("companyId", company.id)
        .is("archivedAt", null)
        .in("status", ["Completed", "Closed"])
        .lt("updatedAt", cutoff)
        .limit(BATCH_LIMIT);

      if (candidates.error) {
        console.error(
          `job-archive: failed to query jobs for ${company.id}`,
          candidates.error
        );
        continue;
      }

      for (const job of candidates.data ?? []) {
        try {
          const eligible = await step.run(`check-${job.id}`, async () =>
            checkEligible(serviceRole, company.id, job.id)
          );
          if (!eligible) continue;

          const update = await serviceRole
            .from("job")
            .update({
              archivedAt: new Date().toISOString(),
              archiveReason: "Scheduled"
            } as any)
            .eq("id", job.id)
            .eq("companyId", company.id)
            .is("archivedAt", null);
          if (update.error) {
            console.error(
              `job-archive: failed to archive ${job.id}`,
              update.error
            );
            continue;
          }
          archivedCount += 1;
        } catch (error) {
          console.error(`job-archive: error processing ${job.id}`, error);
        }
      }
    }

    return { archived: archivedCount };
  }
);

async function checkEligible(
  client: ReturnType<typeof getCarbonServiceRole> | any,
  companyId: string,
  jobId: string
) {
  const db = client as any;
  const [materials, operations, children] = await Promise.all([
    db
      .from("jobMaterial")
      .select("id")
      .eq("jobId", jobId)
      .eq("companyId", companyId),
    db
      .from("jobOperation")
      .select("id")
      .eq("jobId", jobId)
      .eq("companyId", companyId),
    db.from("job").select("id, status, customFields").eq("companyId", companyId)
  ]);

  const materialIds = (materials.data ?? []).map((row: any) => row.id);
  if (materialIds.length > 0) {
    const allocations = await db
      .from("mrpAllocation")
      .select("id")
      .in("jobMaterialId", materialIds)
      .in("status", ["Open", "Partially Consumed"]);
    if ((allocations.data ?? []).length > 0) return false;
  }

  const operationIds = (operations.data ?? []).map((row: any) => row.id);
  if (operationIds.length > 0) {
    const events = await db
      .from("productionEvent")
      .select("id")
      .in("jobOperationId", operationIds)
      .is("endTime", null);
    if ((events.data ?? []).length > 0) return false;
  }

  return !(children.data ?? []).some((child: any) => {
    const parentJobId = (child.customFields as any)?.explodedFrom?.parentJobId;
    return (
      parentJobId === jobId &&
      !["Completed", "Closed", "Cancelled"].includes(child.status)
    );
  });
}
