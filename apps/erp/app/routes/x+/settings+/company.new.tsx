import { assertIsPost } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { setCompanyId } from "@carbon/auth/company.server";
import { updateCompanySession } from "@carbon/auth/session.server";
import { validationError, validator } from "@carbon/form";
import { redis } from "@carbon/kv";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { insertEmployeeJob } from "~/modules/people";
import {
  companyValidator,
  ensureCompanySetupRows,
  insertCompany,
  seedCompany
} from "~/modules/settings";
import { getPermissionCacheKey } from "~/modules/users/users.server";
import { path } from "~/utils/path";

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { userId } = await requirePermissions(request, {
    update: ["settings", "users"]
  });
  const formData = await request.formData();
  const validation = await validator(companyValidator).validate(formData);
  if (validation.error) {
    return validationError(validation.error);
  }

  const client = getCarbonServiceRole();

  const companyInsert = await insertCompany(client, validation.data);
  if (companyInsert.error) {
    console.error(companyInsert.error);
    throw new Error("Fatal: failed to insert company");
  }

  let companyId = companyInsert.data?.id;
  if (!companyId) {
    throw new Error("Fatal: failed to get company ID");
  }

  const seed = await seedCompany(client, companyId, userId);
  if (seed.error) {
    console.error(seed.error);
    throw new Error("Fatal: failed to seed company");
  }

  const setupRows = await ensureCompanySetupRows(client, companyId);
  if (setupRows.error) {
    console.error(setupRows.error);
    throw new Error("Fatal: failed to ensure company setup rows");
  }
  // Get the default location created by seedCompany
  const { data: defaultLocation, error: locationError } = await client
    .from("location")
    .select("id")
    .eq("companyId", companyId)
    .eq("name", "Headquarters")
    .single();

  if (locationError || !defaultLocation) {
    console.error("Failed to get default location:", locationError);
    throw new Error("Fatal: failed to get default location");
  }

  const locationId = defaultLocation.id;

  // Update the default location with company address information
  const { error: updateLocationError } = await client
    .from("location")
    .update({
      addressLine1: validation.data.addressLine1,
      addressLine2: validation.data.addressLine2,
      city: validation.data.city,
      stateProvince: validation.data.stateProvince,
      postalCode: validation.data.postalCode,
      countryCode: validation.data.countryCode,
      updatedBy: userId
    })
    .eq("id", locationId);

  if (updateLocationError) {
    console.error("Failed to update location:", updateLocationError);
    throw new Error("Fatal: failed to update location");
  }

  const [job] = await Promise.all([
    insertEmployeeJob(client, {
      id: userId,
      companyId,
      locationId
    }),
    redis.del(getPermissionCacheKey(userId))
  ]);

  if (job.error) {
    console.error(job.error);
    throw new Error("Fatal: failed to insert job");
  }

  const { data: companyRecord } = await client
    .from("company")
    .select("companyGroupId")
    .eq("id", companyId)
    .single();

  const sessionCookie = await updateCompanySession(
    request,
    companyId,
    companyRecord?.companyGroupId ?? ""
  );
  const companyIdCookie = setCompanyId(companyId);

  throw redirect(path.to.authenticatedRoot, {
    headers: [
      ["Set-Cookie", sessionCookie],
      ["Set-Cookie", companyIdCookie]
    ]
  });
}
