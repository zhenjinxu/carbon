import { requirePermissions } from "@carbon/auth/auth.server";
import { contentDisposition } from "@carbon/utils";
import type { LoaderFunctionArgs } from "react-router";
import templateUrl from "~/assets/templates/delivery-note-import.xlsx?url";

/**
 * 送货单导入模板。
 *
 * 模板是预先设计好的 xlsx（表头 + 明细 + 单位下拉 + 打印设置），
 * 以静态资源随应用打包，这里读出来并指定中文下载名。
 */
export async function loader({ request }: LoaderFunctionArgs) {
  await requirePermissions(request, { view: "inventory" });

  const response = await fetch(new URL(templateUrl, request.url));
  if (!response.ok) {
    throw new Response("送货单导入模板不存在", { status: 500 });
  }
  const buffer = await response.arrayBuffer();

  return new Response(buffer, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDisposition(
        "attachment",
        "送货单导入模板.xlsx"
      ),
      "Cache-Control": "no-store"
    }
  });
}
