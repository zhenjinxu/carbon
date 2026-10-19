import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { path } from "~/utils/path";

export async function loader(_args: LoaderFunctionArgs) {
  throw redirect(path.to.supplierPortalDeliveries);
}
