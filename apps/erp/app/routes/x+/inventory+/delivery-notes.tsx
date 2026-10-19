import { error } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { VStack } from "@carbon/react";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { Outlet, redirect, useLoaderData } from "react-router";
import {
  DeliveryNotesTable,
  getSupplierDeliveryNotes
} from "~/modules/inventory";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";
import { getGenericQueryFilters } from "~/utils/query";

export const handle: Handle = {
  breadcrumb: msg`送货单`,
  to: path.to.deliveryNotes
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "inventory"
  });

  const url = new URL(request.url);
  const searchParams = new URLSearchParams(url.search);
  const search = searchParams.get("search");
  const { limit, offset, sorts, filters } =
    getGenericQueryFilters(searchParams);

  const deliveryNotes = await getSupplierDeliveryNotes(client, companyId, {
    search,
    limit,
    offset,
    sorts,
    filters
  });

  if (deliveryNotes.error) {
    throw redirect(
      path.to.authenticatedRoot,
      await flash(request, error(null, "Error loading delivery notes"))
    );
  }

  return {
    deliveryNotes: deliveryNotes.data ?? [],
    count: deliveryNotes.count ?? 0
  };
}

export default function DeliveryNotesRoute() {
  const { deliveryNotes, count } = useLoaderData<typeof loader>();

  return (
    <VStack spacing={0} className="h-full">
      <DeliveryNotesTable data={deliveryNotes} count={count ?? 0} />
      <Outlet />
    </VStack>
  );
}
