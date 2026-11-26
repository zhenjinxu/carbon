import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import {
  checkJobForMrp,
  persistMrpCheck
} from "~/modules/production/mrp-integrity.server";

export async function action({ request, params }: ActionFunctionArgs) {
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "production"
  });

  const jobId = params.jobId;
  if (!jobId) {
    return data({ ok: false, message: "缺少工单 ID" }, { status: 400 });
  }

  const result = await checkJobForMrp(client, { jobId, companyId });
  const serviceRole = (await getCarbonServiceRole()) as any;
  const persisted = await persistMrpCheck(serviceRole, {
    jobId,
    companyId,
    userId,
    result
  });

  if (persisted.error) {
    console.error("Failed to persist MRP check", persisted.error);
  }

  return data({
    ok: result.status !== "Failed",
    status: result.status,
    message: persisted.message ?? "运算检查通过：未发现阻断性问题",
    errorCount: result.errorCount,
    warningCount: result.warningCount,
    issues: result.issues
  });
}
