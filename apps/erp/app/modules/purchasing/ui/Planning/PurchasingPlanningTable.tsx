import {
  Badge,
  Button,
  Combobox,
  DropdownMenuContent,
  DropdownMenuIcon,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  HStack,
  Loading,
  PulsingDot,
  Status,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
  VStack
} from "@carbon/react";
import { getLocalTimeZone, parseDate } from "@internationalized/date";
import { Trans, useLingui } from "@lingui/react/macro";
import { useDateFormatter, useNumberFormatter } from "@react-aria/i18n";
import type { ColumnDef } from "@tanstack/react-table";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition
} from "react";
import {
  LuBookMarked,
  LuBox,
  LuCircleCheck,
  LuCirclePlay,
  LuClock,
  LuContainer,
  LuGitBranch,
  LuPackage,
  LuSquareChartGantt
} from "react-icons/lu";
import { Link, useFetcher } from "react-router";
import {
  Hyperlink,
  ItemThumbnail,
  MethodItemTypeIcon,
  SupplierAvatar,
  Table
} from "~/components";
import { Enumerable } from "~/components/Enumerable";
import { useLocations } from "~/components/Form/Location";
import { useUnitOfMeasure } from "~/components/Form/UnitOfMeasure";
import { usePermissions } from "~/hooks";
import { itemTypes } from "~/modules/inventory/inventory.models";
import { itemReorderingPolicies } from "~/modules/items/items.models";
import type { SupplierPart } from "~/modules/items/types";
import {
  clearOrdersCache,
  getPurchaseOrdersFromPlanning,
  getReorderPolicyDescription,
  ItemReorderPolicy
} from "~/modules/items/ui/Item/ItemReorderPolicy";
import type { PlanningSource } from "~/modules/shared";
import type { action as mrpAction } from "~/routes/api+/mrp";
import type { action as bulkUpdateAction } from "~/routes/x+/purchasing+/planning.update";
import { useItems } from "~/stores";
import { useSuppliers } from "~/stores/suppliers";
import { path } from "~/utils/path";
import type { PlannedOrder } from "../../purchasing.models";
import type { PurchasingPlanningItem } from "../../types";
import { PurchasingPlanningOrderDrawer } from "./PurchasingPlanningOrderDrawer";

type PlanningRow = PurchasingPlanningItem & {
  sources?: PlanningSource[];
};

type PlanningTableProps = {
  data: PlanningRow[];
  count: number;
  locationId: string;
  periods: { id: string; startDate: string; endDate: string }[];
  snapshotAt?: string | null;
};

const PlanningTable = memo(
  ({ data, count, locationId, periods, snapshotAt }: PlanningTableProps) => {
    const { t } = useLingui();
    const permissions = usePermissions();
    const snapshotIsStale = snapshotAt
      ? Date.now() - new Date(snapshotAt).getTime() > 24 * 60 * 60 * 1000
      : false;
    const [showOnlyActionable, setShowOnlyActionable] = useState(true);

    const actionableRows = useMemo(
      () =>
        showOnlyActionable
          ? data.filter((row) => Number(row.quantityToOrder ?? 0) > 0)
          : data,
      [data, showOnlyActionable]
    );
    const hiddenCount = data.length - actionableRows.length;

    const dateFormatter = useDateFormatter({
      month: "short",
      day: "numeric"
    });
    const snapshotFormatter = useDateFormatter({
      dateStyle: "short",
      timeStyle: "short"
    });

    const numberFormatter = useNumberFormatter();
    const locations = useLocations();
    const unitOfMeasures = useUnitOfMeasure();
    const [suppliers] = useSuppliers();

    const mrpFetcher = useFetcher<typeof mrpAction>();
    const bulkUpdateFetcher = useFetcher<typeof bulkUpdateAction>();

    // biome-ignore lint/correctness/useExhaustiveDependencies: suppressed due to migration
    useEffect(() => {
      if (bulkUpdateFetcher.state !== "idle" || !bulkUpdateFetcher.data) {
        return;
      }

      if (
        bulkUpdateFetcher.data?.success === false &&
        bulkUpdateFetcher.data?.message
      ) {
        toast.error(bulkUpdateFetcher.data.message);
      }

      if (bulkUpdateFetcher.data?.success === true) {
        const purchaseOrders =
          (
            bulkUpdateFetcher.data as {
              purchaseOrders?: { id: string; readableId: string }[];
            }
          )?.purchaseOrders ?? [];

        if (purchaseOrders.length === 0) {
          toast.success(t`Orders submitted`);
        } else {
          toast.success(
            <div className="flex gap-1">
              <span>{t`Orders submitted`}</span>
              <span className="flex flex-wrap gap-2 text-xs">
                {purchaseOrders.map((po) => (
                  <Link
                    key={po.id}
                    to={path.to.purchaseOrder(po.id)}
                    className="underline underline-offset-2 hover:opacity-80"
                  >
                    {po.readableId}
                  </Link>
                ))}
              </span>
            </div>,
            { duration: 8000 }
          );
        }
      }
    }, [bulkUpdateFetcher.state, bulkUpdateFetcher.data]);

    const [suppliersMap, setSuppliersMap] = useState<Record<string, string>>(
      () => {
        const initial: Record<string, string> = {};
        data.forEach((item) => {
          // If there's a preferred supplier, use it
          if (item.preferredSupplierId) {
            initial[item.id] = item.preferredSupplierId;
          }
          // If there's only one supplier, auto-select it regardless of preference
          else if ((item.suppliers as SupplierPart[])?.length === 1) {
            initial[item.id] = (item.suppliers as SupplierPart[])[0].supplierId;
          }
          // Otherwise, use the first available supplier if any
          else if ((item.suppliers as SupplierPart[])?.length > 0) {
            initial[item.id] = (item.suppliers as SupplierPart[])[0].supplierId;
          }
        });

        return initial;
      }
    );

    const isDisabled =
      !permissions.can("create", "production") ||
      bulkUpdateFetcher.state !== "idle" ||
      mrpFetcher.state !== "idle";

    const [items] = useItems();

    // Store orders in a map keyed by item id - calculate on-demand instead of eagerly
    const [ordersMap, setOrdersMap] = useState<Record<string, PlannedOrder[]>>(
      {}
    );

    // Auto-computed planned orders for every row, used as the fallback when
    // bulk-submitting items the user never opened in the drawer.
    const [ordersByItemId, setOrdersByItemId] = useState<
      Map<string, PlannedOrder[]>
    >(new Map());

    // Clear cache when MRP completes
    useEffect(() => {
      if (mrpFetcher.state === "idle" && mrpFetcher.data) {
        clearOrdersCache();
        setOrdersMap({}); // Reset local state to force recalculation
      }
    }, [mrpFetcher.state, mrpFetcher.data]);

    // Clear local state when data changes (e.g., filters, search)
    // biome-ignore lint/correctness/useExhaustiveDependencies: suppressed due to migration
    useEffect(() => {
      setOrdersMap({});
    }, [data]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: suppressed due to migration
    const onBulkUpdate = useCallback(() => {
      // Direct bulk ordering from planning is retired. Buyers must work
      // through purchase requirements so quantities can be split across
      // suppliers and claimed atomically.
      window.location.assign(path.to.purchaseRequirements);
    }, []);

    const [selectedItem, setSelectedItem] =
      useState<PurchasingPlanningItem | null>(null);

    const setOrders = useCallback(
      (item: PurchasingPlanningItem, orders: PlannedOrder[]) => {
        if (item.id) {
          setOrdersMap((prev) => ({
            ...prev,
            [item.id!]: orders
          }));
        }
      },
      []
    );

    const [isPending, startTransition] = useTransition();

    // biome-ignore lint/correctness/useExhaustiveDependencies: suppressed due to migration
    useEffect(() => {
      startTransition(() => {
        const ordersByItemId = new Map<string, PlannedOrder[]>();
        data.forEach((item) => {
          ordersByItemId.set(
            item.id,
            getPurchaseOrdersFromPlanning(
              item,
              periods,
              items,
              suppliersMap[item.id]
            )
          );
        });
        setOrdersByItemId(ordersByItemId);
      });
    }, [data]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: suppressed due to migration
    const columns = useMemo<ColumnDef<PlanningRow>[]>(() => {
      const periodColumns: ColumnDef<PlanningRow>[] = periods.map(
        (period, index) => {
          const isCurrentWeek = index === 0;
          const weekNumber = index + 1;
          const weekKey = `week${weekNumber}` as keyof PlanningRow;
          const startDate = parseDate(period.startDate).toDate(
            getLocalTimeZone()
          );
          const endDate = parseDate(period.endDate).toDate(getLocalTimeZone());

          return {
            accessorKey: weekKey,
            header: () => (
              <VStack spacing={0}>
                <div>
                  {isCurrentWeek ? "Present Week" : `Week ${weekNumber}`}
                </div>
                <div className="text-xs text-muted-foreground">
                  {dateFormatter.format(startDate)} -{" "}
                  {dateFormatter.format(endDate)}
                </div>
              </VStack>
            ),
            cell: ({ row }) => {
              const value = row.getValue<number>(weekKey);
              if (value === undefined) return "-";
              return (
                <span
                  className={value < 0 ? "text-red-500 font-bold" : undefined}
                >
                  {numberFormatter.format(value)}
                </span>
              );
            }
          };
        }
      );

      return [
        {
          accessorKey: "readableIdWithRevision",
          header: t`Item ID`,
          cell: ({ row }) => (
            <HStack
              className="py-1 cursor-pointer"
              onClick={() => {
                setSelectedItem(row.original);
              }}
            >
              <ItemThumbnail
                size="sm"
                thumbnailPath={row.original.thumbnailPath}
                type={row.original.type as "Part"}
              />

              <VStack spacing={0} className="font-medium">
                {row.original.readableIdWithRevision}
                <div className="w-full truncate text-muted-foreground text-xs">
                  {row.original.name}
                </div>
              </VStack>
            </HStack>
          ),
          meta: {
            icon: <LuBookMarked />
          }
        },
        {
          id: "sources",
          header: "上级单据",
          cell: ({ row }) => {
            const sources = row.original.sources ?? [];
            if (sources.length === 0) {
              return <Badge variant="secondary">手动</Badge>;
            }
            return (
              <HStack spacing={1} className="flex-wrap">
                {sources.map((source, index) => (
                  <span
                    key={`${source.type}:${source.id}`}
                    className="whitespace-nowrap"
                  >
                    {index > 0 ? "、" : null}
                    {source.type === "salesOrder" ? (
                      <Hyperlink to={path.to.salesOrder(source.id)}>
                        {source.readableId}
                      </Hyperlink>
                    ) : source.type === "job" ? (
                      <Hyperlink to={path.to.job(source.id)}>
                        {source.readableId}
                      </Hyperlink>
                    ) : (
                      <Badge variant="secondary">{source.readableId}</Badge>
                    )}
                  </span>
                ))}
              </HStack>
            );
          },
          meta: {
            icon: <LuGitBranch />
          }
        },
        {
          accessorKey: "unitOfMeasureCode",
          header: "",
          cell: ({ row }) => (
            <Enumerable
              value={
                unitOfMeasures.find(
                  (uom) => uom.value === row.original.unitOfMeasureCode
                )?.label ?? null
              }
            />
          )
        },
        {
          accessorKey: "preferredSupplierId",
          header: t`Supplier`,
          cell: ({ row }) => {
            const supplierId = suppliersMap[row.original.id];
            if (!supplierId) return <Status color="red">No Supplier</Status>;

            return <SupplierAvatar supplierId={supplierId} />;
          },
          meta: {
            filter: {
              type: "static",
              options: suppliers.map((supplier) => ({
                label: supplier.name,
                value: supplier.id
              }))
            },
            icon: <LuContainer />
          }
        },
        {
          accessorKey: "leadTime",
          header: t`Lead Time`,
          cell: ({ row }) => {
            const leadTime = row.original.leadTime;
            const weeks = Math.ceil(leadTime / 7);
            return (
              <span>
                {weeks} week{weeks > 1 ? "s" : ""}
              </span>
            );
          },
          meta: {
            icon: <LuClock />
          }
        },
        {
          accessorKey: "reorderingPolicy",
          header: t`Reorder Policy`,
          cell: ({ row }) => {
            return (
              <HStack>
                <Tooltip>
                  <TooltipTrigger>
                    <ItemReorderPolicy
                      reorderingPolicy={row.original.reorderingPolicy}
                    />
                  </TooltipTrigger>
                  <TooltipContent>
                    {getReorderPolicyDescription(row.original)}
                  </TooltipContent>
                </Tooltip>
              </HStack>
            );
          },
          meta: {
            filter: {
              type: "static",
              options: itemReorderingPolicies.map((policy) => ({
                label: <ItemReorderPolicy reorderingPolicy={policy} />,
                value: policy
              }))
            },
            icon: <LuCircleCheck />
          }
        },
        {
          accessorKey: "quantityOnHand",
          header: t`On Hand`,
          cell: ({ row }) =>
            numberFormatter.format(row.original.quantityOnHand),
          meta: {
            icon: <LuPackage />,
            renderTotal: true
          }
        },
        ...periodColumns,
        {
          accessorKey: "quantityToOrder",
          header: t`Qty to Order`,
          cell: ({ row }) => {
            const value = row.original.quantityToOrder;
            if (value === undefined || value === 0) return "-";
            return (
              <span className="font-medium">
                {numberFormatter.format(value)}
              </span>
            );
          },
          meta: {
            icon: <LuCirclePlay />
          }
        },
        {
          accessorKey: "type",
          header: t`Type`,
          cell: ({ row }) =>
            row.original.type && (
              <HStack>
                <MethodItemTypeIcon type={row.original.type} />
                <span>{row.original.type}</span>
              </HStack>
            ),
          meta: {
            filter: {
              type: "static",
              options: itemTypes
                .filter((t) => ["Part", "Tool"].includes(t))
                .map((type) => ({
                  label: (
                    <HStack spacing={2}>
                      <MethodItemTypeIcon type={type} />
                      <span>{type}</span>
                    </HStack>
                  ),
                  value: type
                }))
            },
            icon: <LuBox />
          }
        },
        {
          id: "Order",
          header: "",
          cell: ({ row }) => {
            const isBlocked = row.original.purchasingBlocked;
            const qtyToOrder = Number(row.original.quantityToOrder ?? 0);

            if (isBlocked) {
              return (
                <div className="flex justify-end">
                  <Button variant="secondary" isDisabled>
                    Blocked
                  </Button>
                </div>
              );
            }

            if (qtyToOrder <= 0) {
              return (
                <div className="flex justify-end">
                  <Button variant="secondary" isDisabled>
                    已覆盖
                  </Button>
                </div>
              );
            }

            const orders = row.original.id
              ? (ordersByItemId.get(row.original.id) ?? [])
              : [];
            const orderQuantity = orders.reduce(
              (acc, order) =>
                acc + (order.quantity - (order.existingQuantity ?? 0)),
              0
            );
            const hasOrders = orders.length > 0 && orderQuantity > 0;
            return (
              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  leftIcon={hasOrders ? undefined : <LuCircleCheck />}
                  isDisabled={isDisabled}
                  onClick={() => {
                    setSelectedItem(row.original);
                  }}
                >
                  {hasOrders ? (
                    <HStack>
                      <PulsingDot />
                      <span>Order {orderQuantity}</span>
                    </HStack>
                  ) : (
                    "Order"
                  )}
                </Button>
              </div>
            );
          }
        }
      ];
    }, [
      suppliers,
      dateFormatter,
      numberFormatter,
      unitOfMeasures,
      suppliersMap,
      isDisabled
      // Note: ordersMap is intentionally not in deps to avoid column regeneration
      // getOrdersForItem inside the cell will access the latest ordersMap via closure
    ]);

    const renderActions = useCallback(
      (_selectedRows: typeof data) => {
        return (
          <DropdownMenuContent align="end" className="min-w-[200px]">
            <DropdownMenuLabel>Update</DropdownMenuLabel>
            <DropdownMenuSeparator />

            <DropdownMenuItem
              onSelect={() => onBulkUpdate()}
              disabled={bulkUpdateFetcher.state !== "idle"}
            >
              <DropdownMenuIcon icon={<LuSquareChartGantt />} />
              <Trans>Purchase Requirements</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        );
      },
      [bulkUpdateFetcher.state, onBulkUpdate]
    );

    const defaultColumnVisibility = {
      active: false,
      type: false
    };

    const defaultColumnPinning = {
      left: ["readableIdWithRevision"],
      right: ["Order"]
    };

    return (
      <Loading isLoading={isPending}>
        <Table<PlanningRow>
          count={showOnlyActionable ? actionableRows.length : count}
          columns={columns}
          data={actionableRows}
          defaultColumnVisibility={defaultColumnVisibility}
          defaultColumnPinning={defaultColumnPinning}
          primaryAction={
            <div className="flex items-center gap-2">
              <Combobox
                asButton
                size="sm"
                value={locationId}
                options={locations}
                onChange={(selected) => {
                  window.location.href = getLocationPath(selected);
                }}
              />
              <Button asChild size="sm" variant="secondary">
                <Link to={path.to.purchaseRequirements}>
                  <Trans>Purchase Requirements</Trans>
                </Link>
              </Button>
              <mrpFetcher.Form
                method="post"
                action={path.to.api.mrp(locationId)}
              >
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      type="submit"
                      variant="secondary"
                      rightIcon={<LuCirclePlay />}
                      isDisabled={mrpFetcher.state !== "idle"}
                      isLoading={mrpFetcher.state !== "idle"}
                    >
                      MRP 预测/刷新
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    只更新供需预测，不建采购单；工单完工、采购收货、工单取消后会自动刷新。
                  </TooltipContent>
                </Tooltip>
              </mrpFetcher.Form>
              <span
                className={
                  snapshotIsStale
                    ? "text-xs text-amber-600"
                    : "text-xs text-muted-foreground"
                }
              >
                {snapshotAt
                  ? `数据截至 ${snapshotFormatter.format(new Date(snapshotAt))}${
                      snapshotIsStale ? "（可能已过期）" : ""
                    }`
                  : "尚未运行 MRP 预测"}
              </span>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={showOnlyActionable}
                  onCheckedChange={setShowOnlyActionable}
                />
                仅显示需采购
                {showOnlyActionable && hiddenCount > 0
                  ? `（已隐藏 ${hiddenCount} 条已覆盖需求）`
                  : ""}
              </label>
            </div>
          }
          renderActions={renderActions}
          title={t`Planning`}
          table="planning"
          withSavedView
          withSelectableRows
        />

        {selectedItem && (
          <PurchasingPlanningOrderDrawer
            locationId={locationId}
            selectedItem={selectedItem}
            setSelectedItem={setSelectedItem}
            selectedSupplier={suppliersMap[selectedItem.id]}
            orders={
              selectedItem.id
                ? ordersMap[selectedItem.id] ||
                  getPurchaseOrdersFromPlanning(
                    selectedItem,
                    periods,
                    items,
                    suppliersMap[selectedItem.id]
                  )
                : []
            }
            setOrders={setOrders}
            periods={periods}
            isOpen={!!selectedItem}
            onClose={() => setSelectedItem(null)}
            onSupplierChange={(itemId, supplierId) => {
              setSuppliersMap((prev) => ({
                ...prev,
                [itemId]: supplierId
              }));
            }}
          />
        )}
      </Loading>
    );
  }
);

PlanningTable.displayName = "PlanningTable";

export default PlanningTable;

function getLocationPath(locationId: string) {
  return `${path.to.purchasingPlanning}?location=${locationId}`;
}
