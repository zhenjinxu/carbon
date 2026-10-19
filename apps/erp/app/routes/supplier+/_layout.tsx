import { Button, TooltipProvider } from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { Form, NavLink, Outlet, useLoaderData } from "react-router";
import { requireSupplierAccount } from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);

  const supplier = await client
    .from("supplier")
    .select("name")
    .eq("id", supplierId)
    .eq("companyId", companyId)
    .single();

  return {
    supplierName: supplier.data?.name ?? "供应商门户"
  };
}

const navItems = [
  { label: "供应商信息", to: path.to.supplierPortalProfile },
  { label: "送货单", to: path.to.supplierPortalDeliveries },
  { label: "采购订单", to: path.to.supplierPortalOrders }
];

export default function SupplierPortalLayout() {
  const { supplierName } = useLoaderData<typeof loader>();

  return (
    <TooltipProvider>
      <div className="min-h-[100dvh] bg-muted text-foreground">
        <header className="sticky top-0 z-20 border-b bg-card">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between px-4">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">
                {supplierName}
              </div>
              <div className="text-xs text-muted-foreground">供应商门户</div>
            </div>
            <Form method="post" action={path.to.logout}>
              <Button variant="secondary" size="md" type="submit">
                退出登录
              </Button>
            </Form>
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
