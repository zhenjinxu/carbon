import { requirePermissions } from "@carbon/auth/auth.server";
import { VStack } from "@carbon/react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { getJobs } from "~/modules/production";
import { JobsTable } from "~/modules/production/ui/Jobs";
import { getLocationsList } from "~/modules/resources";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";
import { getGenericQueryFilters } from "~/utils/query";

export const handle: Handle = {
  breadcrumb: "工单历史",
  to: path.to.archivedJobs
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await requirePermissions(request, {
    view: "production",
    role: "employee",
    bypassRls: true
  });

  const url = new URL(request.url);
  const searchParams = new URLSearchParams(url.search);
  const search = searchParams.get("search");
  const { limit, offset, sorts, filters } =
    getGenericQueryFilters(searchParams);

  const [jobs, locations] = await Promise.all([
    getJobs(client, companyId, {
      search,
      archivedOnly: true,
      limit,
      offset,
      sorts,
      filters
    }),
    getLocationsList(client, companyId)
  ]);

  return {
    count: jobs.count ?? 0,
    jobs: jobs.data ?? [],
    locations: locations.data ?? [],
    tags: []
  };
}

export default function ArchivedJobsRoute() {
  const { count, tags, jobs } = useLoaderData<typeof loader>();

  return (
    <VStack spacing={0} className="h-full">
      <JobsTable
        data={jobs}
        count={count}
        tags={tags}
        title="工单历史"
        allowCreate={false}
      />
    </VStack>
  );
}
