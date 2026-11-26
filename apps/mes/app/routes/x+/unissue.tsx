import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { path, requestReferrer } from "~/utils/path";

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, userId } = await requirePermissions(request, {
    update: "production"
  });

  const formData = await request.formData();
  const materialId = String(formData.get("materialId") ?? "");
  const jobOperationId = String(formData.get("jobOperationId") ?? "");
  const quantity = Number(formData.get("quantity") ?? 0);

  if (
    !materialId ||
    !jobOperationId ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    throw redirect(
      requestReferrer(request) ?? path.to.operations,
      await flash(
        request,
        error(null, "A positive return quantity is required")
      )
    );
  }

  const serviceRole = await getCarbonServiceRole();
  const result = await serviceRole.functions.invoke("issue", {
    body: {
      type: "unissueMaterial",
      materialId,
      jobOperationId,
      quantity,
      companyId,
      userId
    }
  });

  if (result.error) {
    throw redirect(
      requestReferrer(request) ?? path.to.operations,
      await flash(request, error(result.error, "Failed to return material"))
    );
  }

  throw redirect(
    requestReferrer(request) ?? path.to.operations,
    await flash(request, success("Material returned to inventory"))
  );
}
