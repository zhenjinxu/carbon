import { assertIsPost, error, success } from "@carbon/auth";
import { requirePermissions } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import {
  Badge,
  Button,
  Heading,
  HStack,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from "@carbon/react";
import { formatDate } from "@carbon/utils";
import { getLocalTimeZone, today } from "@internationalized/date";
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  Form,
  redirect,
  useLoaderData,
  useNavigation,
  useSubmit
} from "react-router";
import {
  createPurchaseOrderFromRequirements,
  generatePurchaseRequirements,
  getPurchaseRequirements
} from "~/modules/purchasing";
import { getLocationsList } from "~/modules/resources";
import { getOrCreatePeriods } from "~/modules/shared/shared.server";
import { getUserDefaults } from "~/modules/users/users.server";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

const WEEKS_TO_PLAN = 12 * 4;
const PAGE_SIZE = 25;

export const handle: Handle = {
  breadcrumb: msg`Purchase Requirements`,
  to: path.to.purchaseRequirements
};

type AllocationLine = {
  key: string;
  requirementId: string;
  supplierId: string;
  quantity: string;
};

async function getDefaultLocation(
  client: any,
  companyId: string,
  userId: string,
  requested: string | null
) {
  if (requested) return requested;
  const defaults = await getUserDefaults(client, userId, companyId);
  if (defaults.data?.locationId) return defaults.data.locationId;
  const locations = await getLocationsList(client, companyId);
  return locations.data?.[0]?.id ?? null;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId, userId } = await requirePermissions(request, {
    view: "purchasing",
    bypassRls: true
  });

  const url = new URL(request.url);
  const locationId = await getDefaultLocation(
    client,
    companyId,
    userId,
    url.searchParams.get("location")
  );

  if (!locationId) {
    throw redirect(
      path.to.purchasing,
      await flash(request, error(null, "No location found"))
    );
  }

  const [requirements, suppliers] = await Promise.all([
    getPurchaseRequirements(client, companyId, { includeCompleted: true }),
    client
      .from("supplier")
      .select("id, name")
      .eq("companyId", companyId)
      .or("supplierStatus.eq.Active,supplierStatus.is.null")
      .order("name")
  ]);

  if (requirements.error) {
    throw redirect(
      path.to.purchasing,
      await flash(
        request,
        error(requirements.error, "Failed to load purchase requirements")
      )
    );
  }

  if (suppliers.error) {
    throw redirect(
      path.to.purchasing,
      await flash(request, error(suppliers.error, "Failed to load suppliers"))
    );
  }

  return {
    requirements: requirements.data ?? [],
    suppliers: suppliers.data ?? [],
    locationId
  };
}

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await requirePermissions(request, {
    create: "purchasing",
    bypassRls: true
  });

  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");
  const locationId = String(formData.get("locationId") ?? "");
  const periods = await getOrCreatePeriods(
    today(getLocalTimeZone()),
    WEEKS_TO_PLAN
  );

  if (intent === "generate") {
    if (!locationId) {
      throw redirect(
        path.to.purchaseRequirements,
        await flash(request, error(null, "Location is required"))
      );
    }

    const result = await generatePurchaseRequirements(client, {
      companyId,
      locationId,
      userId,
      periods: periods.map((period) => period.id)
    });

    if (result.error) {
      throw redirect(
        path.to.purchaseRequirements,
        await flash(
          request,
          error(result.error, "Failed to generate purchase requirements")
        )
      );
    }

    throw redirect(
      path.to.purchaseRequirements,
      await flash(
        request,
        success(
          `Purchase requirements generated: ${result.data?.created ?? 0} created, ${result.data?.updated ?? 0} updated`
        )
      )
    );
  }

  if (intent === "order") {
    const rawPayload = String(formData.get("payload") ?? "[]");
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      parsed = null;
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw redirect(
        path.to.purchaseRequirements,
        await flash(request, error(null, "Select at least one requirement"))
      );
    }

    // One requirement can occur more than once: that is the explicit split
    // across suppliers. Aggregate duplicate requirement/supplier pairs before
    // calling the atomic RPC, then create one PO per supplier.
    const bySupplier = new Map<string, Map<string, number>>();
    for (const value of parsed) {
      if (!value || typeof value !== "object") continue;
      const line = value as Record<string, unknown>;
      const requirementId = String(line.requirementId ?? "");
      const supplierId = String(line.supplierId ?? "");
      const quantity = Number(line.quantity ?? 0);
      if (!requirementId || !supplierId) continue;
      if (!Number.isFinite(quantity) || quantity <= 0) continue;

      const requirementsForSupplier =
        bySupplier.get(supplierId) ?? new Map<string, number>();
      requirementsForSupplier.set(
        requirementId,
        (requirementsForSupplier.get(requirementId) ?? 0) + quantity
      );
      bySupplier.set(supplierId, requirementsForSupplier);
    }

    if (bySupplier.size === 0) {
      throw redirect(
        path.to.purchaseRequirements,
        await flash(
          request,
          error(null, "Each selected line needs a supplier and quantity")
        )
      );
    }

    const createdOrders: string[] = [];
    for (const [supplierId, quantities] of bySupplier) {
      const lines = [...quantities].map(([requirementId, quantity]) => ({
        requirementId,
        quantity
      }));
      const result = await createPurchaseOrderFromRequirements(client, {
        companyId,
        userId,
        supplierId,
        locationId,
        lines
      });

      if (result.error) {
        throw redirect(
          path.to.purchaseRequirements,
          await flash(
            request,
            error(result.error, "Failed to create purchase order")
          )
        );
      }

      const data = result.data as {
        purchaseOrderId?: string;
        purchaseOrderReadableId?: string;
      } | null;
      if (data?.purchaseOrderReadableId) {
        createdOrders.push(data.purchaseOrderReadableId);
      }
    }

    throw redirect(
      path.to.purchaseOrders,
      await flash(
        request,
        success(
          `Created ${createdOrders.length} purchase order(s): ${createdOrders.join(", ")}`
        )
      )
    );
  }

  throw redirect(
    path.to.purchaseRequirements,
    await flash(request, error(null, "Unknown action"))
  );
}

export default function PurchaseRequirementsRoute() {
  const { requirements, suppliers, locationId } =
    useLoaderData<typeof loader>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [allocations, setAllocations] = useState<AllocationLine[]>([]);
  const [jobFilter, setJobFilter] = useState("");
  const [salesOrderFilter, setSalesOrderFilter] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [page, setPage] = useState(1);

  const defaultSupplierId = selectedSupplierId || suppliers[0]?.id || "";

  const filteredRequirements = useMemo(() => {
    const jobNeedle = jobFilter.trim().toLowerCase();
    const salesOrderNeedle = salesOrderFilter.trim().toLowerCase();
    return requirements.filter((requirement) => {
      const jobMatches =
        !jobNeedle ||
        (requirement.jobReadableId ?? "").toLowerCase().includes(jobNeedle);
      const salesOrderMatches =
        !salesOrderNeedle ||
        (requirement.salesOrderReadableId ?? "")
          .toLowerCase()
          .includes(salesOrderNeedle);
      const statusMatches =
        showHistory ||
        requirement.status === "Open" ||
        requirement.status === "Partially Ordered";
      return jobMatches && salesOrderMatches && statusMatches;
    });
  }, [requirements, jobFilter, salesOrderFilter, showHistory]);

  useEffect(() => {
    setPage(1);
  }, [jobFilter, salesOrderFilter, showHistory]);

  const pageCount = Math.max(
    1,
    Math.ceil(filteredRequirements.length / PAGE_SIZE)
  );
  const currentPage = Math.min(page, pageCount);
  const pageRows = filteredRequirements.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  const requirementsById = useMemo(
    () =>
      new Map(requirements.map((requirement) => [requirement.id, requirement])),
    [requirements]
  );

  const selectedRequirementIds = new Set(
    allocations.map((allocation) => allocation.requirementId)
  );

  const toggleRequirement = (requirementId: string) => {
    if (selectedRequirementIds.has(requirementId)) {
      setAllocations((current) =>
        current.filter(
          (allocation) => allocation.requirementId !== requirementId
        )
      );
      return;
    }

    const requirement = requirementsById.get(requirementId);
    if (!requirement || requirement.openQuantity <= 0) return;
    setAllocations((current) => [
      ...current,
      {
        key: `${requirementId}-${Date.now()}-${Math.random()}`,
        requirementId,
        supplierId: defaultSupplierId,
        quantity: requirement.openQuantity.toFixed(2)
      }
    ]);
  };

  const updateAllocation = (
    key: string,
    patch: Partial<Pick<AllocationLine, "supplierId" | "quantity">>
  ) => {
    setAllocations((current) =>
      current.map((allocation) =>
        allocation.key === key ? { ...allocation, ...patch } : allocation
      )
    );
  };

  const removeAllocation = (key: string) => {
    setAllocations((current) =>
      current.filter((allocation) => allocation.key !== key)
    );
  };

  const splitAllocation = (key: string) => {
    const allocation = allocations.find((line) => line.key === key);
    if (!allocation) return;
    const quantity = Number(allocation.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    const first = Math.round((quantity / 2) * 100) / 100;
    const second = Math.round((quantity - first) * 100) / 100;

    setAllocations((current) => {
      const updated = current.map((line) =>
        line.key === key ? { ...line, quantity: first.toFixed(2) } : line
      );
      const index = updated.findIndex((line) => line.key === key);
      updated.splice(index + 1, 0, {
        key: `${allocation.requirementId}-${Date.now()}-${Math.random()}`,
        requirementId: allocation.requirementId,
        supplierId: allocation.supplierId,
        quantity: second.toFixed(2)
      });
      return updated;
    });
  };

  const hasInvalidAllocation = allocations.some(
    (allocation) =>
      !allocation.supplierId ||
      !Number.isFinite(Number(allocation.quantity)) ||
      Number(allocation.quantity) <= 0
  );
  const allocationTotals = new Map<string, number>();
  for (const allocation of allocations) {
    allocationTotals.set(
      allocation.requirementId,
      (allocationTotals.get(allocation.requirementId) ?? 0) +
        Number(allocation.quantity)
    );
  }
  const hasOverAllocation = [...allocationTotals].some(
    ([requirementId, total]) => {
      const requirement = requirementsById.get(requirementId);
      return !requirement || total > requirement.openQuantity + 0.0001;
    }
  );

  const handleCreateOrders = () => {
    if (allocations.length === 0 || hasInvalidAllocation) return;
    submit(
      {
        intent: "order",
        locationId,
        payload: JSON.stringify(
          allocations.map((allocation) => ({
            requirementId: allocation.requirementId,
            supplierId: allocation.supplierId,
            quantity: Number(allocation.quantity)
          }))
        )
      },
      { method: "post" }
    );
  };

  return (
    <VStack spacing={4} className="p-4 w-full max-w-[100rem] mx-auto">
      <HStack className="w-full justify-between">
        <div>
          <Heading size="h3">
            <Trans>Purchase Requirements</Trans>
          </Heading>
          <p className="text-sm text-muted-foreground mt-1">
            <Trans>
              Select requirements, enter a quantity, and choose a supplier. A
              requirement can be split across suppliers and purchase orders.
            </Trans>
          </p>
        </div>
        <Form method="post" className="flex items-center gap-2">
          <input type="hidden" name="intent" value="generate" />
          <input type="hidden" name="locationId" value={locationId} />
          <Button type="submit" variant="secondary">
            <Trans>Generate from Planning</Trans>
          </Button>
        </Form>
      </HStack>

      <div className="rounded-md border border-border p-3">
        <HStack spacing={3} className="flex-wrap items-end">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">
              <Trans>Production Order</Trans>
            </span>
            <input
              value={jobFilter}
              onChange={(event) => setJobFilter(event.target.value)}
              placeholder="J000001"
              className="h-9 w-44 rounded-md border border-input bg-transparent px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">
              <Trans>Sales Order</Trans>
            </span>
            <input
              value={salesOrderFilter}
              onChange={(event) => setSalesOrderFilter(event.target.value)}
              placeholder="SO000001"
              className="h-9 w-44 rounded-md border border-input bg-transparent px-3 text-sm"
            />
          </label>
          <Button
            variant="secondary"
            onClick={() => {
              setJobFilter("");
              setSalesOrderFilter("");
            }}
          >
            <Trans>Clear Filters</Trans>
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showHistory}
              onChange={(event) => setShowHistory(event.target.checked)}
              className="size-4 accent-primary"
            />
            <span className="text-muted-foreground">
              <Trans>Show ordered / history</Trans>
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm ml-auto">
            <span className="text-muted-foreground">
              <Trans>Default Supplier</Trans>
            </span>
            <select
              value={defaultSupplierId}
              onChange={(event) => setSelectedSupplierId(event.target.value)}
              className="h-9 min-w-56 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="" disabled>
                <Trans>Select supplier</Trans>
              </option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>
        </HStack>
      </div>

      <Table>
        <Thead>
          <Tr>
            <Th />
            <Th>
              <Trans>Requirement</Trans>
            </Th>
            <Th>
              <Trans>Item</Trans>
            </Th>
            <Th>
              <Trans>Production Order</Trans>
            </Th>
            <Th>
              <Trans>Sales Order</Trans>
            </Th>
            <Th>
              <Trans>Source</Trans>
            </Th>
            <Th>
              <Trans>Required Date</Trans>
            </Th>
            <Th>
              <Trans>Quantity</Trans>
            </Th>
            <Th>
              <Trans>Allocated</Trans>
            </Th>
            <Th>
              <Trans>Open Quantity</Trans>
            </Th>
            <Th>
              <Trans>Status</Trans>
            </Th>
            <Th>
              <Trans>Purchase Orders</Trans>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {filteredRequirements.length === 0 ? (
            <Tr>
              <Td colSpan={12}>
                <span className="text-sm text-muted-foreground">
                  <Trans>
                    No purchase requirements match the current filters.
                  </Trans>
                </span>
              </Td>
            </Tr>
          ) : (
            pageRows.map((requirement) => (
              <Tr key={requirement.id}>
                <Td>
                  <input
                    type="checkbox"
                    checked={selectedRequirementIds.has(requirement.id)}
                    disabled={requirement.openQuantity <= 0}
                    onChange={() => toggleRequirement(requirement.id)}
                  />
                </Td>
                <Td>{requirement.requirementId}</Td>
                <Td>
                  <div className="flex flex-col">
                    <span>
                      {requirement.itemReadableId ?? requirement.itemId}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {requirement.itemName ?? ""}
                    </span>
                  </div>
                </Td>
                <Td>{requirement.jobReadableId ?? "—"}</Td>
                <Td>{requirement.salesOrderReadableId ?? "—"}</Td>
                <Td>{requirement.sourceType}</Td>
                <Td>
                  {requirement.requiredDate
                    ? formatDate(requirement.requiredDate)
                    : "—"}
                </Td>
                <Td>{Number(requirement.quantity).toFixed(2)}</Td>
                <Td>{requirement.allocatedQuantity.toFixed(2)}</Td>
                <Td>{requirement.openQuantity.toFixed(2)}</Td>
                <Td>
                  <Badge
                    variant={
                      requirement.status === "Open"
                        ? "green"
                        : requirement.status === "Partially Ordered"
                          ? "yellow"
                          : "secondary"
                    }
                  >
                    {requirement.status}
                  </Badge>
                </Td>
                <Td>
                  <div className="flex flex-col gap-1 text-xs">
                    {requirement.allocations.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      requirement.allocations.map((allocation, index) => (
                        <span
                          key={`${allocation.purchaseOrderLineId}-${index}`}
                        >
                          {allocation.purchaseOrderReadableId ?? "—"} ·{" "}
                          {allocation.supplierName ?? "—"} ·{" "}
                          {allocation.quantity.toFixed(2)}
                        </span>
                      ))
                    )}
                  </div>
                </Td>
              </Tr>
            ))
          )}
        </Tbody>
      </Table>

      <HStack className="w-full justify-between text-sm text-muted-foreground">
        <span>
          {filteredRequirements.length} requirements · page {currentPage} /{" "}
          {pageCount}
        </span>
        <HStack spacing={2}>
          <Button
            variant="secondary"
            size="sm"
            disabled={currentPage <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            <Trans>Previous</Trans>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={currentPage >= pageCount}
            onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
          >
            <Trans>Next</Trans>
          </Button>
        </HStack>
      </HStack>

      {allocations.length > 0 ? (
        <div className="rounded-md border border-border p-3 w-full">
          <HStack className="justify-between mb-2">
            <Heading size="h4">
              <Trans>Selected Allocation Lines</Trans>
            </Heading>
            <span className="text-sm text-muted-foreground">
              {allocations.length} line(s)
            </span>
          </HStack>
          <Table>
            <Thead>
              <Tr>
                <Th>
                  <Trans>Requirement</Trans>
                </Th>
                <Th>
                  <Trans>Item</Trans>
                </Th>
                <Th>
                  <Trans>Production / Sales Order</Trans>
                </Th>
                <Th>
                  <Trans>Supplier</Trans>
                </Th>
                <Th>
                  <Trans>Quantity</Trans>
                </Th>
                <Th />
              </Tr>
            </Thead>
            <Tbody>
              {allocations.map((allocation) => {
                const requirement = requirementsById.get(
                  allocation.requirementId
                );
                if (!requirement) return null;
                return (
                  <Tr key={allocation.key}>
                    <Td>{requirement.requirementId}</Td>
                    <Td>{requirement.itemReadableId ?? requirement.itemId}</Td>
                    <Td>
                      {requirement.jobReadableId ?? "—"} /{" "}
                      {requirement.salesOrderReadableId ?? "—"}
                    </Td>
                    <Td>
                      <select
                        value={allocation.supplierId}
                        onChange={(event) =>
                          updateAllocation(allocation.key, {
                            supplierId: event.target.value
                          })
                        }
                        className="h-9 min-w-52 rounded-md border border-input bg-transparent px-2 text-sm"
                      >
                        <option value="" disabled>
                          <Trans>Select supplier</Trans>
                        </option>
                        {suppliers.map((supplier) => (
                          <option key={supplier.id} value={supplier.id}>
                            {supplier.name}
                          </option>
                        ))}
                      </select>
                    </Td>
                    <Td>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        max={requirement.openQuantity}
                        value={allocation.quantity}
                        onChange={(event) =>
                          updateAllocation(allocation.key, {
                            quantity: event.target.value
                          })
                        }
                        className="h-9 w-28 rounded-md border border-input bg-transparent px-2 text-sm"
                      />
                    </Td>
                    <Td>
                      <HStack spacing={1}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => splitAllocation(allocation.key)}
                        >
                          <Trans>Split</Trans>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeAllocation(allocation.key)}
                        >
                          <Trans>Remove</Trans>
                        </Button>
                      </HStack>
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
          {hasOverAllocation ? (
            <p className="text-sm text-red-500 mt-2">
              <Trans>
                Split quantities exceed the open requirement quantity.
              </Trans>
            </p>
          ) : null}
          <HStack className="justify-end mt-3">
            <Button
              variant="primary"
              onClick={handleCreateOrders}
              disabled={
                allocations.length === 0 ||
                hasInvalidAllocation ||
                hasOverAllocation ||
                navigation.state !== "idle"
              }
            >
              <Trans>Create Purchase Order</Trans>
            </Button>
          </HStack>
        </div>
      ) : null}
    </VStack>
  );
}
