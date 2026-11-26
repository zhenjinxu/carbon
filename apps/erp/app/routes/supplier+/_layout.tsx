import { Button, TooltipProvider } from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { Form, NavLink, Outlet, useLoaderData } from "react-router";
import {
  getSupplierPortalCompanies,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, supplierId, userId } =
    await requireSupplierAccount(request);

  const [supplier, companies] = await Promise.all([
    client
      .from("supplier")
      .select("name")
      .eq("id", supplierId)
      .eq("companyId", companyId)
      .single(),
    getSupplierPortalCompanies(client, userId)
  ]);

  return {
    supplierName: supplier.data?.name ?? "供应商门户",
    companyId,
    companies: companies.data ?? []
  };
}

const navItems = [
  { label: "供应商信息", to: path.to.supplierPortalProfile },
  { label: "送货单", to: path.to.supplierPortalDeliveries },
  { label: "采购订单", to: path.to.supplierPortalOrders }
];

export default function SupplierPortalLayout() {
  const { supplierName, companyId, companies } = useLoaderData<typeof loader>();
  const currentCompany = companies.find(
    (company) => company.companyId === companyId
  );

  return (
    <TooltipProvider>
      <div className="min-h-[100dvh] bg-muted text-foreground">
        <header className="sticky top-0 z-20 border-b bg-card">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-3 px-4">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">
                {supplierName}
              </div>
              <div className="text-xs text-muted-foreground">供应商门户</div>
            </div>
            <div className="flex min-w-0 items-center gap-3">
              {companies.length > 0 ? (
                companies.length > 1 ? (
                  <Form
                    method="post"
                    action={path.to.supplierPortalSwitchCompany}
                    className="flex items-center gap-1"
                  >
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      公司
                    </span>
                    <select
                      name="companyId"
                      defaultValue={companyId}
                      onChange={(event) =>
                        event.currentTarget.form?.requestSubmit()
                      }
                      className="h-8 max-w-[220px] rounded-md border bg-background px-2 text-xs"
                    >
                      {companies.map((company) => (
                        <option
                          key={company.companyId}
                          value={company.companyId}
                        >
                          {company.companyName}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" variant="secondary" size="sm">
                      切换
                    </Button>
                  </Form>
                ) : (
                  <span className="truncate text-xs text-muted-foreground">
                    {currentCompany?.companyName ?? companyId}
                  </span>
                )
              ) : null}
              <Form method="post" action={path.to.logout}>
                <Button variant="secondary" size="md" type="submit">
                  退出登录
                </Button>
              </Form>
            </div>
          </div>
        </header>
        <div className="mx-auto grid w-full max-w-7xl gap-4 px-4 py-4 md:grid-cols-[220px_minmax(0,1fr)]">
          <aside className="rounded-lg border bg-card p-2 md:sticky md:top-[72px] md:h-[calc(100dvh-88px)]">
            <nav className="flex gap-2 md:flex-col">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </aside>
          <main className="min-w-0">
            <Outlet />
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
