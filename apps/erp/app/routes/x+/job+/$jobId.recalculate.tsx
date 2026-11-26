import { error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { recalculateJobRequirements } from "~/modules/production";
import { path, requestReferrer } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  const { companyId, userId } = await requirePermissions(request, {
    update: "production",
    role: "employee"
  });
  const { jobId } = params;
  if (!jobId) throw new Error("Could not find jobId");

  const recalculate = await recalculateJobRequirements(getCarbonServiceRole(), {
    id: jobId,
    companyId,
    userId
  });
  if (recalculate.error) {
    throw redirect(
      requestReferrer(request) ?? path.to.job(jobId),
      await flash(
        request,
        error(recalculate.error, "Failed to recalculate job requirements")
      )
    );
  }

  // Recalculation can reduce the demand (quantity or BOM change): release the
  // surplus allocations right away so the material is available again.
  await (getCarbonServiceRole() as any).rpc(
    "release_surplus_mrp_allocations_for_job",
    { p_job_id: jobId, p_user_id: userId }
  );

  throw redirect(
    requestReferrer(request) ?? path.to.job(jobId),
    await flash(request, success("Updated job"))
  );
}
