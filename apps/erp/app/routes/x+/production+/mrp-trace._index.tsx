import { requirePermissions } from "@carbon/auth/auth.server";
import { Badge, Button, Card, Heading, HStack, VStack } from "@carbon/react";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`MRP 追溯`,
  to: path.to.mrpTrace
};

// Format timestamps on the server so the server and the client render exactly
// the same text (a locale/timezone dependent format causes React hydration
// errors #418/#423/#425).
const TRACE_TIME_ZONE = "Asia/Shanghai";
function formatTraceTimestamp(isoString: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TRACE_TIME_ZONE
  }).format(new Date(isoString));
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "production",
    role: "employee"
  });

  const db = client as any;
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const runs = await db
    .from("mrpTraceRun")
    .select(
      "id, mrpRunId, rootJobId, salesOrderId, status, nodeCount, passCount, warningCount, errorCount, createdAt"
    )
    .eq("companyId", companyId)
    .gte("createdAt", since)
    .order("createdAt", { ascending: false })
    .limit(200);

  const rootJobIds = [
    ...new Set(
      (runs.data ?? [])
        .map((run: { rootJobId: string | null }) => run.rootJobId)
        .filter((id: string | null): id is string => Boolean(id))
    )
  ];

  const jobs =
    rootJobIds.length > 0
      ? await db
          .from("job")
          .select("id, jobId")
          .eq("companyId", companyId)
          .in("id", rootJobIds)
      : { data: [] as { id: string; jobId: string }[] };

  const jobReadableIdById = new Map(
    (jobs.data ?? []).map((job: { id: string; jobId: string }) => [
      job.id,
      job.jobId
    ])
  );

  return {
    runs: (runs.data ?? []).map(
      (run: {
        id: string;
        rootJobId: string | null;
        nodeCount: number;
        passCount: number;
        warningCount: number;
        errorCount: number;
        createdAt: string;
        status: string;
      }) => ({
        ...run,
        rootJobReadableId: run.rootJobId
          ? (jobReadableIdById.get(run.rootJobId) ?? null)
          : null,
        createdAtLabel: formatTraceTimestamp(run.createdAt)
      })
    )
  };
}

function resultBadge(run: { errorCount: number; warningCount: number }) {
  if (run.errorCount > 0) return <Badge variant="destructive">Error</Badge>;
  if (run.warningCount > 0) return <Badge variant="secondary">Warning</Badge>;
  return <Badge variant="outline">Pass</Badge>;
}

export default function MrpTraceRoute() {
  const { runs } = useLoaderData<typeof loader>();

  return (
    <VStack spacing={4} className="p-6">
      <HStack className="w-full justify-between">
        <VStack spacing={1}>
          <Heading size="h3">MRP 追溯</Heading>
          <p className="text-sm text-muted-foreground">
            每次 MRP 运算的追溯快照（保留 90 天）
          </p>
        </VStack>
      </HStack>

      <Card>
        {runs.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">
            还没有 MRP 追溯记录。在工单材料页点 Create 生成一次运算后即可查看。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-3">运算时间</th>
                  <th className="p-3">触发工单</th>
                  <th className="p-3">节点数</th>
                  <th className="p-3">校验</th>
                  <th className="p-3">结果</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {runs.map((run: any) => (
                  <tr key={run.id} className="border-b border-border/60">
                    <td className="p-3 whitespace-nowrap">
                      {run.createdAtLabel}
                    </td>
                    <td className="p-3">
                      {run.rootJobReadableId ? (
                        <Link
                          to={path.to.job(run.rootJobId!)}
                          className="underline"
                        >
                          {run.rootJobReadableId}
                        </Link>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="p-3">{run.nodeCount}</td>
                    <td className="p-3">
                      {run.passCount} / {run.warningCount} / {run.errorCount}
                    </td>
                    <td className="p-3">{resultBadge(run as any)}</td>
                    <td className="p-3 text-right">
                      <Button asChild variant="secondary" size="sm">
                        <Link to={path.to.mrpTraceRun(run.id)}>查看追溯</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </VStack>
  );
}
