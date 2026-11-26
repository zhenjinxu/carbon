import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import { validationError, validator } from "@carbon/form";
import { msg } from "@lingui/core/macro";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { jobCompleteValidator, runMRP } from "~/modules/production";
import type { Handle } from "~/utils/handle";
import { path, requestReferrer } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`Jobs`,
  to: path.to.jobs,
  module: "production"
};

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "production"
  });

  const formData = await request.formData();
  const validation = await validator(jobCompleteValidator).validate(formData);

  if (validation.error) {
    return validationError(validation.error);
  }

  const { jobId } = params;
  if (!jobId) throw new Error("Could not find jobId");

  const {
    quantityComplete,
    completionConfirmed,
    completionReason,
    salesOrderId,
    salesOrderLineId,
    locationId,
    storageUnitId,
    leftoverAction,
    leftoverShipQuantity
  } = validation.data;

  const makeToOrder = !!salesOrderId || !!salesOrderLineId;

  // Get job data to calculate leftovers
  const job = await client
    .from("job")
    .select("quantity")
    .eq("id", jobId)
    .single();
  if (job.error) {
    throw redirect(
      requestReferrer(request) ?? path.to.job(jobId),
      await flash(request, error(job.error, "Failed to get job data"))
    );
  }

  const originalQuantity = job.data?.quantity ?? 0;
  const quantityMismatch =
    Number(quantityComplete) !== Number(originalQuantity);
  const trimmedCompletionReason = completionReason?.trim() ?? "";

  if (
    quantityMismatch &&
    (completionConfirmed !== "true" || !trimmedCompletionReason)
  ) {
    throw redirect(
      requestReferrer(request) ?? path.to.job(jobId),
      await flash(
        request,
        error(null, "完工数量与工单数量不一致，请勾选确认并填写完工差异说明")
      )
    );
  }

  const leftoverQuantity = Math.max(0, quantityComplete - originalQuantity);
  const hasLeftover = leftoverQuantity > 0;

  let quantityToShip = originalQuantity;

  if (hasLeftover && leftoverAction) {
    switch (leftoverAction) {
      case "ship":
        quantityToShip = quantityComplete;
        break;
      case "split":
        quantityToShip = originalQuantity + (leftoverShipQuantity ?? 0);
        break;
    }
  }

  const rpc = await client.rpc("complete_job_to_inventory", {
    p_job_id: jobId,
    p_quantity_complete: quantityComplete,
    p_storage_unit_id: storageUnitId ?? undefined,
    p_location_id: locationId ?? undefined,
    p_company_id: companyId,
    p_user_id: userId
  });

  if (rpc.error) {
    throw redirect(
      requestReferrer(request) ?? path.to.job(jobId),
      await flash(request, error(rpc.error, "Failed to complete job"))
    );
  }

  // Make to Order child-job outputs were received into stock; consume those
  // allocations and issue the assemblies into this parent so they do not stay
  // available as free inventory for later MRP runs.
  const consumeMto = await (client as any).rpc(
    "consume_make_to_order_allocations_for_job",
    { p_job_id: jobId, p_user_id: userId }
  );
  if (consumeMto.error) {
    console.error(
      "Failed to consume Make to Order allocations after job completion",
      consumeMto.error
    );
  }

  if (makeToOrder) {
    const quantityShippedUpdate = await client
      .from("job")
      .update({
        quantityShipped: quantityToShip,
        updatedAt: new Date().toISOString(),
        updatedBy: userId
      })
      .eq("id", jobId);

    if (quantityShippedUpdate.error) {
      throw redirect(
        requestReferrer(request) ?? path.to.job(jobId),
        await flash(
          request,
          error(quantityShippedUpdate.error, "Failed to update job")
        )
      );
    }
  }

  if (quantityMismatch) {
    const reasonUpdate = await client
      .from("job")
      .update({
        completionReason: trimmedCompletionReason,
        updatedAt: new Date().toISOString(),
        updatedBy: userId
      })
      .eq("id", jobId);

    if (reasonUpdate.error) {
      console.error("Failed to save job completion reason", reasonUpdate.error);
    }
  }

  // Keep the planning snapshots in sync: completing a job changes both the
  // material demand and the finished-goods supply.
  try {
    await runMRP(getCarbonServiceRole(), {
      type: "job",
      id: jobId,
      companyId,
      userId
    });
  } catch (mrpError) {
    console.error(
      "Failed to refresh MRP forecasts after job completion",
      mrpError
    );
  }

  throw redirect(
    requestReferrer(request) ?? path.to.job(jobId),
    await flash(request, success("Job completed successfully"))
  );
}
