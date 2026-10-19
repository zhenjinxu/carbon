import { requireAuthSession } from "@carbon/auth/session.server";
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireAuthSession(request);
  const isSupplierPortal = process.env.CARBON_PORTAL_MODE === "supplier";
  throw redirect(
    isSupplierPortal ? path.to.supplierPortalRoot : path.to.authenticatedRoot
  );
}

export default function IndexRoute() {
  return (
    <p>
      Oops. You shouldn't see this page. Eventually it will be a landing page.
    </p>
  );
}
