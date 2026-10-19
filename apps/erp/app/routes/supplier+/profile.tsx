import { Badge, Card, CardContent, CardHeader, CardTitle } from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import {
  getSupplierPortalProfile,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);

  const supplier = await getSupplierPortalProfile(client, {
    companyId,
    supplierId
  });

  if (supplier.error) {
    throw new Response("Failed to load supplier profile", { status: 500 });
  }

  if (!supplier.data) {
    throw new Response("Supplier profile not found", { status: 404 });
  }

  return { supplier: supplier.data };
}

function valueOrDash(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 ? value : "-";
}

export default function SupplierPortalProfileRoute() {
  const { supplier } = useLoaderData<typeof loader>();

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-normal">供应商信息</h1>
        <p className="text-sm text-muted-foreground">
          Carbon 中维护的供应商基础信息。
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{supplier.name}</CardTitle>
            {supplier.status ? (
              <Badge variant="blue">{supplier.status}</Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 rounded-2xl sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              联系电话（手机）
            </div>
            <div className="text-sm">{valueOrDash(supplier.phone)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              邮箱
            </div>
            <div className="text-sm">{valueOrDash(supplier.email)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              网站
            </div>
            <div className="text-sm">{valueOrDash(supplier.website)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              地址
            </div>
            <div className="text-sm">{valueOrDash(supplier.addressLine1)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              城市
            </div>
            <div className="text-sm">{valueOrDash(supplier.city)}</div>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">
              国家
            </div>
            <div className="text-sm">{valueOrDash(supplier.countryCode)}</div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
