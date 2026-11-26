import { error } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { setCompanyId } from "@carbon/auth/company.server";
import { flash, updateCompanySession } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { path } from "~/utils/path";

export async function loader() {
  throw redirect(path.to.supplierPortalOrders);
}

export async function action({ request }: ActionFunctionArgs) {
  const { userId } = await requirePermissions(request, { role: "supplier" });

  const formData = await request.formData();
  const companyId = String(formData.get("companyId") ?? "").trim();

  if (!companyId) {
    throw redirect(
      path.to.supplierPortalOrders,
      await flash(request, error(null, "缺少目标公司"))
    );
  }

  const serviceRole = getCarbonServiceRole();
  const [account, company] = await Promise.all([
    serviceRole
      .from("supplierAccount")
      .select("companyId, supplierId")
      .eq("id", userId)
      .eq("companyId", companyId)
      .eq("active", true)
      .maybeSingle(),
    serviceRole
      .from("company")
      .select("companyGroupId")
      .eq("id", companyId)
      .maybeSingle()
  ]);

  if (account.error || !account.data) {
    throw redirect(
      path.to.supplierPortalOrders,
      await flash(request, error(null, "当前账号没有该公司的供应商权限"))
    );
  }

  if (company.error || !company.data) {
    throw redirect(
      path.to.supplierPortalOrders,
      await flash(request, error(null, "目标公司不存在"))
    );
  }

  const sessionCookie = await updateCompanySession(
    request,
    companyId,
    company.data.companyGroupId ?? ""
  );
  const companyIdCookie = setCompanyId(companyId);

  throw redirect(path.to.supplierPortalOrders, {
    headers: [
      ["Set-Cookie", sessionCookie],
      ["Set-Cookie", companyIdCookie]
    ]
  });
}
