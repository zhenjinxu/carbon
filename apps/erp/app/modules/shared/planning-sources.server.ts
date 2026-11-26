import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlanningSource } from "./types";

type ForecastSourceRow = {
  itemId: string;
  job: { id: string; jobId: string } | null;
  salesOrderLine: {
    id: string;
    salesOrderId: string;
    salesOrder: { id: string; salesOrderId: string } | null;
  } | null;
  demandProjectionId: string | null;
};

type OpenSalesOrderLineRow = {
  itemId: string;
  documentId: string | null;
  documentReadableId: string | null;
};

type OpenJobMaterialLineRow = {
  itemId: string;
  jobId: string;
  jobReadableId: string;
};

/**
 * Resolve the parent document(s) that create demand for a planning row.
 *
 * Three independent sources can raise demand:
 *  1. top-level sales order lines (`openSalesOrderLines`, Buy/non-MTO only);
 *  2. job material lines (`openJobMaterialLines`, non-MTO only);
 *  3. BOM-derived demand written by MRP (`demandForecastSource`, which also
 *     carries the originating sales order / parent job / demand projection).
 *
 * The planning RPC aggregates demand by item, so a row can legitimately have
 * more than one parent document; callers render every distinct source.
 */
export async function getPlanningSources(
  client: SupabaseClient<Database>,
  {
    companyId,
    locationId,
    itemIds,
    periodIds
  }: {
    companyId: string;
    locationId: string;
    itemIds: string[];
    periodIds: string[];
  }
): Promise<Map<string, PlanningSource[]>> {
  const result = new Map<string, PlanningSource[]>();
  if (itemIds.length === 0) return result;

  const add = (itemId: string, source: PlanningSource) => {
    const list = result.get(itemId) ?? [];
    if (
      list.some(
        (existing) => existing.type === source.type && existing.id === source.id
      )
    ) {
      return;
    }
    list.push(source);
    result.set(itemId, list);
  };

  const [forecastSources, openSalesLines, openJobMaterials] = await Promise.all(
    [
      periodIds.length > 0
        ? client
            .from("demandForecastSource")
            .select(
              `
                itemId,
                job:job!demandForecastSource_jobId_fkey(id, jobId),
                salesOrderLine:salesOrderLine!demandForecastSource_salesOrderLineId_fkey(
                  id,
                  salesOrderId,
                  salesOrder:salesOrder(id, salesOrderId)
                ),
                demandProjectionId
              `
            )
            .eq("companyId", companyId)
            .eq("locationId", locationId)
            .in("itemId", itemIds)
            .in("periodId", periodIds)
        : Promise.resolve({ data: [], error: null }),
      client
        .from("openSalesOrderLines")
        .select(
          "itemId, ...salesOrder(documentReadableId:salesOrderId, documentId:id)"
        )
        .eq("companyId", companyId)
        .eq("locationId", locationId)
        .in("itemId", itemIds),
      client
        .from("openJobMaterialLines")
        .select("itemId, jobId, jobReadableId")
        .eq("companyId", companyId)
        .eq("locationId", locationId)
        .in("itemId", itemIds)
    ]
  );

  if (forecastSources.error) {
    console.error("Failed to load MRP demand sources", forecastSources.error);
  } else {
    for (const row of (forecastSources.data ?? []) as ForecastSourceRow[]) {
      if (row.salesOrderLine?.salesOrder) {
        add(row.itemId, {
          type: "salesOrder",
          id: row.salesOrderLine.salesOrder.id,
          readableId: row.salesOrderLine.salesOrder.salesOrderId
        });
      } else if (row.job) {
        add(row.itemId, {
          type: "job",
          id: row.job.id,
          readableId: row.job.jobId
        });
      } else if (row.demandProjectionId) {
        add(row.itemId, {
          type: "projection",
          id: row.demandProjectionId,
          readableId: "预测"
        });
      }
    }
  }

  if (openSalesLines.error) {
    console.error(
      "Failed to load open sales order lines",
      openSalesLines.error
    );
  } else {
    for (const row of (openSalesLines.data ?? []) as OpenSalesOrderLineRow[]) {
      if (row.documentId && row.documentReadableId) {
        add(row.itemId, {
          type: "salesOrder",
          id: row.documentId,
          readableId: row.documentReadableId
        });
      }
    }
  }

  if (openJobMaterials.error) {
    console.error(
      "Failed to load open job material lines",
      openJobMaterials.error
    );
  } else {
    for (const row of (openJobMaterials.data ??
      []) as OpenJobMaterialLineRow[]) {
      add(row.itemId, {
        type: "job",
        id: row.jobId,
        readableId: row.jobReadableId
      });
    }
  }

  const order: Record<PlanningSource["type"], number> = {
    salesOrder: 0,
    job: 1,
    projection: 2
  };
  for (const [itemId, sources] of result) {
    result.set(
      itemId,
      sources.sort(
        (a, b) =>
          order[a.type] - order[b.type] ||
          a.readableId.localeCompare(b.readableId)
      )
    );
  }

  return result;
}

/**
 * The last time the forecast MRP wrote demand/supply data for this
 * company/location. Planning pages are snapshots: they only change when the
 * forecast MRP runs again.
 */
export async function getPlanningSnapshotAt(
  client: SupabaseClient<Database>,
  { companyId, locationId }: { companyId: string; locationId: string }
): Promise<string | null> {
  const tables = [
    "demandActual",
    "demandForecast",
    "supplyActual",
    "supplyForecast"
  ] as const;

  const results = await Promise.all(
    tables.map((table) =>
      client
        .from(table)
        .select("createdAt, updatedAt")
        .eq("companyId", companyId)
        .eq("locationId", locationId)
        .order("updatedAt", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
    )
  );

  const timestamps: string[] = [];
  for (const result of results) {
    if (result.error) {
      console.error("Failed to read MRP snapshot timestamp", result.error);
      continue;
    }
    const row = result.data as {
      createdAt: string | null;
      updatedAt: string | null;
    } | null;
    const timestamp = row?.updatedAt ?? row?.createdAt;
    if (timestamp) timestamps.push(timestamp);
  }

  return timestamps.sort().at(-1) ?? null;
}
