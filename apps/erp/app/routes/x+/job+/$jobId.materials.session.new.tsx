import { error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import { insertStockTransfer } from "~/modules/inventory";
import { getJob, runMRP } from "~/modules/production";
import { expandJobRequirements } from "~/modules/production/mrp-expansion.server";
import {
  checkJobForMrp,
  isJobFullyCovered,
  persistMrpCheck
} from "~/modules/production/mrp-integrity.server";

const jobMaterialsSessionValidator = z.object({
  jobId: z.string(),
  items: z.string().transform((str, ctx) => {
    try {
      const parsed = JSON.parse(str);
      const itemsSchema = z.array(
        z.object({
          id: z.string(), // Job material ID
          itemId: z.string(), // Actual item ID
          itemReadableId: z.string(),
          description: z.string(),
          action: z.enum(["order", "transfer", "make"]),
          quantity: z.number().optional(),
          requiresSerialTracking: z.boolean(),
          requiresBatchTracking: z.boolean(),
          storageUnitId: z.string().nullable().optional()
        })
      );
      return itemsSchema.parse(parsed);
      // biome-ignore lint/correctness/noUnusedVariables: suppressed due to migration
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid JSON format for items"
      });
      return z.NEVER;
    }
  })
});

export async function action({ request, params }: ActionFunctionArgs) {
  const { client, companyId, userId } = await requirePermissions(request, {
    create: "production"
  });

  const { jobId } = params;
  if (!jobId) throw new Error("Job ID is required");

  const formData = await request.formData();

  const validation = await validator(jobMaterialsSessionValidator).validate(
    formData
  );

  if (validation.error) {
    return data(
      { success: false, message: "Invalid session data" },
      await flash(request, error(validation.error, "Invalid session data"))
    );
  }

  const { items: sessionItems } = validation.data;

  const jobResult = await getJob(client, jobId);
  if (jobResult.error || !jobResult.data) {
    return data(
      { success: false, message: "Failed to get job information" },
      await flash(
        request,
        error(jobResult.error, "Failed to get job information")
      )
    );
  }

  const job = jobResult.data;
  const locationId = job.locationId;

  if (!job.id) {
    return data(
      { success: false, message: "Job not found" },
      await flash(request, error(null, "Job not found"))
    );
  }

  if (!locationId) {
    return data(
      { success: false, message: "Job location is required" },
      await flash(
        request,
        error("Job location is required", "Invalid job configuration")
      )
    );
  }

  const transferItems = sessionItems.filter(
    (item) => item.action === "transfer"
  );

  // "make" lines (Make-to-Order children) and "order" lines (buy materials) both
  // trigger the recursive expansion below.
  const makeOrOrderItems = sessionItems.filter(
    (item) => item.action === "order" || item.action === "make"
  );

  let hasTransfer = false;
  let hasPurchaseRequirement = false;
  let hasJobs = false;

  const createdJobLabels: string[] = [];
  const createdRequirementLabels: string[] = [];

  // Per-item reasons for work that could not be created. They are returned to
  // the user instead of silently reporting a successful session with nothing in
  // it.
  const skipped: string[] = [];

  if (transferItems.length > 0) {
    // Process transfer items and build transfer lines first
    // Only create stock transfer after validating we have valid lines
    const transferLines = [];

    for await (const item of transferItems) {
      if (!item.storageUnitId || !item.quantity || !item.id) {
        skipped.push(
          `${item.itemReadableId}: no storage unit or quantity to transfer`
        );
        continue;
      }

      // Find available sources for this item (excluding the target storage unit)
      const { data: availableSources, error: sourcesError } = await client.rpc(
        "get_item_storage_unit_requirements_by_location_and_item",
        {
          company_id: companyId,
          location_id: locationId,
          item_id: item.itemId
        }
      );

      if (sourcesError) {
        skipped.push(
          `${item.itemReadableId}: could not check available stock for transfer`
        );
        continue;
      }

      // Filter out the target storage unit and only include storage units with
      // available quantity. A null source is legitimate: it means "stock that is
      // not in any storage unit" and moving it into a unit is a put-away.
      const validSources =
        availableSources?.filter(
          (source) =>
            source.storageUnitId !== item.storageUnitId &&
            source.quantityOnHandInStorageUnit >
              source.quantityRequiredByStorageUnit
        ) || [];

      if (validSources.length === 0) {
        skipped.push(
          `${item.itemReadableId}: no stock available in another storage unit`
        );
        continue;
      }

      // Sort sources by available quantity (descending) to prioritize storage units with more stock
      validSources.sort((a, b) => {
        const aAvailable =
          a.quantityOnHandInStorageUnit - a.quantityRequiredByStorageUnit;
        const bAvailable =
          b.quantityOnHandInStorageUnit - b.quantityRequiredByStorageUnit;
        return bAvailable - aAvailable;
      });

      // Distribute the required quantity across available sources
      let remainingQuantity = item.quantity;

      for (const source of validSources) {
        if (remainingQuantity <= 0) break;

        const availableQuantity =
          source.quantityOnHandInStorageUnit -
          source.quantityRequiredByStorageUnit;
        const transferQuantity = Math.min(remainingQuantity, availableQuantity);

        if (transferQuantity > 0) {
          const transferLine = {
            itemId: item.itemId, // Use the actual item ID, not the job material ID
            fromStorageUnitId: source.storageUnitId,
            toStorageUnitId: item.storageUnitId,
            quantity: transferQuantity,
            requiresSerialTracking: item.requiresSerialTracking,
            requiresBatchTracking: item.requiresBatchTracking
          };

          transferLines.push(transferLine);
          remainingQuantity -= transferQuantity;
        }
      }
    }

    // Expand lines with serial tracking (similar to stock transfer new.tsx)
    const linesWithExpandedSerialTracking = transferLines.reduce<
      typeof transferLines
    >((acc, line) => {
      // If quantity contains a decimal, ignore the line (as per requirements)
      if (line.quantity && !Number.isInteger(line.quantity)) {
        return acc;
      }

      // If item requires serial tracking and quantity is a whole number > 1
      if (line.requiresSerialTracking && line.quantity && line.quantity > 1) {
        // Break out into multiple lines with quantity 1
        acc.push(
          ...Array.from({ length: line.quantity }, () => ({
            ...line,
            quantity: 1
          }))
        );
      } else {
        acc.push(line);
      }
      return acc;
    }, []);

    if (linesWithExpandedSerialTracking.length > 0) {
      const createStockTransfer = await insertStockTransfer(client, {
        locationId,
        lines: linesWithExpandedSerialTracking,
        companyId,
        createdBy: userId
      });

      if (createStockTransfer.error || !createStockTransfer.data) {
        return data(
          { success: false, message: "Failed to create stock transfer" },
          await flash(
            request,
            error(createStockTransfer.error, "Failed to create stock transfer")
          )
        );
      }

      hasTransfer = true;
    }
  }

  if (makeOrOrderItems.length > 0) {
    // Idempotency: when every material is already covered by a child job or
    // by open purchase/production allocations, Create must not allocate the
    // same demand again (it would double the purchase quantity).
    const fullyCovered = await isJobFullyCovered(client, {
      jobId: job.id,
      companyId
    });
    if (fullyCovered) {
      const message = "所有物料已由现有工单、采购单或库存覆盖，无需重复创建";
      return data(
        { success: true, message, errors: [] },
        await flash(request, success(message))
      );
    }

    // Pre-flight integrity check: block the run on missing BOM data.
    const mrpCheck = await checkJobForMrp(client, {
      jobId: job.id,
      companyId
    });
    const serviceRole = (await getCarbonServiceRole()) as any;
    const persistedCheck = await persistMrpCheck(serviceRole, {
      jobId: job.id,
      companyId,
      userId,
      result: mrpCheck
    });
    if (mrpCheck.errorCount > 0) {
      const message = `运算检查未通过：${persistedCheck.message ?? ""}`;
      return data(
        {
          success: false,
          message,
          errors: mrpCheck.issues.map(
            (issue) => `${issue.ruleCode}: ${issue.message}`
          )
        },
        await flash(request, error(null, message))
      );
    }

    const company = await client
      .from("company")
      .select("companyGroupId")
      .eq("id", companyId)
      .single();

    // Recursive MRP explosion: one work order per BOM level, purchase orders
    // for the leaf materials. The parent keeps its direct children only; a
    // Make-to-Order child is produced by its own job and its sub-assembly is
    // moved out of the parent so the same demand is not counted twice.
    const expansion = await expandJobRequirements(client, {
      jobId: job.id,
      companyId,
      companyGroupId: company.data?.companyGroupId ?? "",
      userId,
      locationId
    });

    // The expansion writes jobs and purchase orders, but the planning snapshot
    // is written by the forecast MRP. Refresh it here so the planning pages do
    // not stay on the pre-expansion snapshot.
    if (
      expansion.createdJobs.length > 0 ||
      expansion.purchaseRequirements.length > 0
    ) {
      try {
        await runMRP(serviceRole, {
          type: "location",
          id: locationId,
          companyId,
          userId
        });
      } catch (mrpError) {
        console.error(
          "Failed to refresh MRP forecasts after job expansion",
          mrpError
        );
      }
    }

    if (expansion.createdJobs.length > 0) {
      hasJobs = true;
      for (const createdJob of expansion.createdJobs) {
        createdJobLabels.push(
          `${createdJob.jobId} ${createdJob.itemReadableId} x ${createdJob.quantity}`
        );
      }
    }

    if (expansion.purchaseRequirements.length > 0) {
      hasPurchaseRequirement = true;
      createdRequirementLabels.push(...expansion.purchaseRequirements);
    }

    if (expansion.skipped.length > 0) {
      skipped.push(...expansion.skipped);
    }
  }

  const createdItems: string[] = [];
  if (hasTransfer) createdItems.push("stock transfer");
  if (hasPurchaseRequirement)
    createdItems.push(
      `${createdRequirementLabels.length} purchase requirement(s)`
    );
  if (hasJobs) createdItems.push(`${createdJobLabels.length} job(s)`);

  const skippedDetails = skipped.slice(0, 3).join("; ");
  const skippedSuffix =
    skipped.length > 3
      ? `${skippedDetails} and ${skipped.length - 3} more`
      : skippedDetails;
  const visibleSkipped = skipped.slice(0, 50);

  // Never report success when nothing was created: the Actions panel is the
  // only feedback the user gets, and a "successful" empty session hides items
  // that could not be ordered (for example a buy item without a supplier).
  if (createdItems.length === 0) {
    if (skipped.length > 0) {
      const message = `Nothing was created. ${skippedSuffix}`;
      console.error(`[Job Materials Session] ${message}`);
      return data(
        { success: false, message, errors: visibleSkipped },
        await flash(request, error(null, message))
      );
    }

    // Nothing new was needed (the jobs / purchase orders already exist).
    // Treat it as a completed action so the Actions panel clears instead of
    // staying open and inviting another click.
    const message = "相关生产单/采购单已存在，无需重复创建";
    return data(
      { success: true, message, errors: [] },
      await flash(request, success(message))
    );
  }

  const successMessage =
    skipped.length > 0
      ? `Successfully created ${createdItems.join(
          ", "
        )}. Skipped ${skipped.length} item(s): ${skippedSuffix}`
      : `Successfully created ${createdItems.join(", ")}`;
  const flashSuccessMessage =
    successMessage.length > 700
      ? `${successMessage.slice(0, 700)}…`
      : successMessage;

  return data(
    {
      success: true,
      message: flashSuccessMessage,
      errors: skipped.length > 0 ? visibleSkipped : undefined
    },
    await flash(request, success(flashSuccessMessage))
  );
}
