import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import {
  jobStatus,
  recalculateJobRequirements,
  runMRP,
  updateJobStatus
} from "~/modules/production";
import {
  checkJobForMrp,
  persistMrpCheck
} from "~/modules/production/mrp-integrity.server";
import { path, requestReferrer } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    update: "production"
  });

  const { jobId: id } = params;
  if (!id) throw new Error("Could not find id");

  const url = new URL(request.url);
  const shouldSchedule = url.searchParams.get("schedule") === "1";

  const formData = await request.formData();
  const status = formData.get("status") as (typeof jobStatus)[number];
  const selectedPurchaseOrdersBySupplierId = formData.get(
    "selectedPurchaseOrdersBySupplierId"
  ) as string | null;

  if (!status || !jobStatus.includes(status)) {
    throw redirect(
      path.to.job(id),
      await flash(request, error(null, "Invalid status"))
    );
  }

  if (status === "Ready") {
    const { data } = await client
      .from("job")
      .select("item(itemReplenishment(manufacturingBlocked))")
      .eq("id", id)
      .single();

    if (data?.item?.itemReplenishment?.manufacturingBlocked) {
      throw redirect(
        requestReferrer(request) ?? path.to.job(id),
        await flash(request, error(null, "Manufacturing is blocked"))
      );
    }

    // Releasing a job hands the assemblies to the shop, so every sub-assembly
    // must carry at least one operation. The dialog in JobHeader shows the same
    // rule in the UI; enforcing it here keeps API callers honest.
    const assemblyMakeMethods = await client
      .from("jobMakeMethod")
      .select("id, itemId")
      .eq("jobId", id)
      .not("parentMaterialId", "is", null);

    if (assemblyMakeMethods.error) {
      throw redirect(
        requestReferrer(request) ?? path.to.job(id),
        await flash(
          request,
          error(
            assemblyMakeMethods.error,
            "Failed to check assembly operations"
          )
        )
      );
    }

    const assemblyIds = (assemblyMakeMethods.data ?? []).map(
      (makeMethod) => makeMethod.id
    );

    if (assemblyIds.length > 0) {
      const [operations, items] = await Promise.all([
        client
          .from("jobOperation")
          .select("jobMakeMethodId")
          .in("jobMakeMethodId", assemblyIds),
        client
          .from("item")
          .select("id, readableId")
          .in(
            "id",
            (assemblyMakeMethods.data ?? []).map(
              (makeMethod) => makeMethod.itemId
            )
          )
      ]);

      const makeMethodsWithOperations = new Set(
        (operations.data ?? []).map((operation) => operation.jobMakeMethodId)
      );

      const readableIdByItemId = new Map(
        (items.data ?? []).map((item) => [item.id, item.readableId])
      );

      const assembliesWithoutOperations = (
        assemblyMakeMethods.data ?? []
      ).filter((makeMethod) => !makeMethodsWithOperations.has(makeMethod.id));

      if (assembliesWithoutOperations.length > 0) {
        const labels = assembliesWithoutOperations.map(
          (makeMethod) =>
            readableIdByItemId.get(makeMethod.itemId) ?? makeMethod.itemId
        );

        throw redirect(
          requestReferrer(request) ?? path.to.job(id),
          await flash(
            request,
            error(
              null,
              `Cannot release: these assemblies have no operations yet: ${labels.join(", ")}. Refresh the job method (remove and re-add the assembly) so its routing is copied, then release.`
            )
          )
        );
      }
    }
  }

  if (["Planned", "Ready"].includes(status)) {
    const serviceRole = await getCarbonServiceRole();

    // Pre-flight integrity check before the job drives purchasing/production.
    const mrpCheck = await checkJobForMrp(client, { jobId: id, companyId });
    const persistedCheck = await persistMrpCheck(serviceRole, {
      jobId: id,
      companyId,
      userId,
      result: mrpCheck
    });
    if (mrpCheck.errorCount > 0) {
      throw redirect(
        requestReferrer(request) ?? path.to.job(id),
        await flash(
          request,
          error(
            null,
            `运算检查未通过，无法发布：${persistedCheck.message ?? ""}`
          )
        )
      );
    }

    await recalculateJobRequirements(serviceRole, {
      id,
      companyId,
      userId
    });
  }

  if (["Ready", "Planned"].includes(status) && shouldSchedule) {
    try {
      const purchaseOrdersBySupplierId = JSON.parse(
        selectedPurchaseOrdersBySupplierId ?? "{}"
      );

      const serviceRole = getCarbonServiceRole();
      const [scheduler] = await Promise.all([
        serviceRole.functions.invoke("schedule", {
          body: {
            jobId: id,
            companyId,
            userId,
            mode: "initial",
            direction: "backward"
          }
        }),
        serviceRole.functions.invoke("create", {
          body: {
            type: "purchaseOrderFromJob",
            jobId: id,
            purchaseOrdersBySupplierId,
            companyId,
            userId
          }
        })
      ]);

      if (scheduler.error) {
        throw redirect(
          requestReferrer(request) ?? path.to.job(id),
          await flash(request, error(scheduler.error, "Failed to schedule job"))
        );
      }

      if (status === "Ready") {
        await client
          .from("job")
          .update({
            releasedDate: new Date().toISOString()
          })
          .eq("id", id);
      }
    } catch (err) {
      console.error(err);
      throw redirect(
        requestReferrer(request) ?? path.to.job(id),
        await flash(request, error(err, "Failed to schedule job"))
      );
    }
  }

  const update = await updateJobStatus(client, {
    id,
    status,
    assignee: ["Cancelled"].includes(status) ? null : undefined,
    updatedBy: userId
  });
  if (update.error) {
    throw redirect(
      requestReferrer(request) ?? path.to.job(id),
      await flash(request, error(update.error, "Failed to update job status"))
    );
  }

  // Plan A: a cancelled job gives its allocations back to the pool, and a
  // completed job consumes whatever it actually issued.
  if (status === "Cancelled") {
    const serviceRole = await getCarbonServiceRole();
    await (serviceRole as any).rpc("release_mrp_allocations_for_job", {
      p_job_id: id,
      p_user_id: userId
    });
  }

  if (status === "Completed") {
    const serviceRole = await getCarbonServiceRole();
    await (serviceRole as any).rpc("reconcile_mrp_allocations_for_job", {
      p_job_id: id,
      p_user_id: userId
    });
    await (serviceRole as any).rpc(
      "consume_make_to_order_allocations_for_job",
      {
        p_job_id: id,
        p_user_id: userId
      }
    );
  }

  if (status === "Closed") {
    const serviceRole = await getCarbonServiceRole();
    await serviceRole.functions.invoke("close-job", {
      body: { jobId: id, userId, companyId }
    });
  }

  // Planned/Ready may have just created purchase orders above; the other
  // statuses change demand/supply too. Refresh after those writes so the
  // planning snapshot includes the new jobs/POs instead of the pre-release
  // state.
  if (
    ["Planned", "Ready", "Cancelled", "Completed", "Closed"].includes(status)
  ) {
    try {
      await runMRP(getCarbonServiceRole(), {
        type: "job",
        id,
        companyId,
        userId
      });
    } catch (mrpError) {
      console.error(
        "Failed to refresh MRP forecasts after job status change",
        mrpError
      );
    }
  }

  if (status === "Planned") {
    throw redirect(
      path.to.jobMaterials(id),
      await flash(request, success("Job marked as planned"))
    );
  }

  throw redirect(
    requestReferrer(request) ?? path.to.job(id),
    await flash(request, success("Updated job status"))
  );
}
