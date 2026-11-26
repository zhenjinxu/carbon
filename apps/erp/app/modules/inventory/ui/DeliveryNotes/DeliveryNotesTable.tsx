import { Button, MenuIcon, MenuItem } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useCallback, useMemo } from "react";
import {
  LuBookMarked,
  LuCalendar,
  LuClipboardList,
  LuClock,
  LuHash,
  LuPencil,
  LuUser
} from "react-icons/lu";
import { Link, useNavigate } from "react-router";
import { EmployeeAvatar, Hyperlink, SupplierAvatar, Table } from "~/components";
import { useDateFormatter, usePermissions, useUrlParams } from "~/hooks";
import type { SupplierDeliveryNote } from "~/modules/inventory";
import { ReceiptStatus, type receiptStatusType } from "~/modules/inventory";
import { usePeople, useSuppliers } from "~/stores";
import { path } from "~/utils/path";

type DeliveryNotesTableProps = {
  data: SupplierDeliveryNote[];
  count: number;
};

const DeliveryNotesTable = memo(({ data, count }: DeliveryNotesTableProps) => {
  const [params] = useUrlParams();
  const { t } = useLingui();
  const { formatDate } = useDateFormatter();
  const navigate = useNavigate();
  const permissions = usePermissions();
  const [people] = usePeople();
  const [suppliers] = useSuppliers();

  const columns = useMemo<ColumnDef<SupplierDeliveryNote>[]>(() => {
    return [
      {
        accessorKey: "receiptId",
        header: t`送货单号`,
        cell: ({ row }) => (
          <Hyperlink to={path.to.deliveryNote(row.original.id!)}>
            {row.original.receiptId}
          </Hyperlink>
        ),
        meta: { icon: <LuBookMarked /> }
      },
      {
        accessorKey: "status",
        header: t`状态`,
        cell: (item) => (
          <ReceiptStatus
            status={item.getValue<(typeof receiptStatusType)[number]>()}
          />
        ),
        meta: { icon: <LuClock /> }
      },
      {
        accessorKey: "sourceDocumentReadableId",
        header: t`采购订单`,
        cell: ({ row }) => {
          if (!row.original.sourceDocumentId)
            return row.original.sourceDocumentReadableId;
          return (
            <Hyperlink
              to={path.to.purchaseOrderDetails(row.original.sourceDocumentId)}
            >
              {row.original.sourceDocumentReadableId}
            </Hyperlink>
          );
        },
        meta: { icon: <LuClipboardList /> }
      },
      {
        id: "supplierId",
        header: t`供应商`,
        cell: ({ row }) => (
          <SupplierAvatar supplierId={row.original.supplierId} />
        ),
        meta: {
          filter: {
            type: "static",
            options: suppliers?.map((supplier) => ({
              value: supplier.id,
              label: supplier.name
            }))
          },
          icon: <LuUser />
        }
      },
      {
        accessorKey: "externalDocumentId",
        header: t`供应商送货单号`,
        cell: (item) => item.getValue(),
        meta: { icon: <LuHash /> }
      },
      {
        accessorKey: "createdAt",
        header: t`创建于`,
        cell: (item) => formatDate(item.getValue<string>()),
        meta: { icon: <LuCalendar /> }
      },
      {
        id: "createdBy",
        header: t`创建人`,
        cell: ({ row }) => (
          <EmployeeAvatar employeeId={row.original.createdBy} />
        ),
        meta: {
          filter: {
            type: "static",
            options: people.map((employee) => ({
              value: employee.id,
              label: employee.name
            }))
          },
          icon: <LuUser />
        }
      }
    ];
  }, [formatDate, people, suppliers, t]);

  const renderContextMenu = useCallback(
    (row: SupplierDeliveryNote) => (
      <MenuItem
        disabled={!permissions.can("view", "inventory")}
        onClick={() => {
          navigate(`${path.to.deliveryNote(row.id!)}?${params.toString()}`);
        }}
      >
        <MenuIcon icon={<LuPencil />} />
        <Trans>查看送货单</Trans>
      </MenuItem>
    ),
    [navigate, params, permissions]
  );

  return (
    <Table<SupplierDeliveryNote>
      data={data}
      columns={columns}
      count={count}
      defaultColumnPinning={{ left: ["receiptId"] }}
      defaultColumnVisibility={{ createdBy: false }}
      primaryAction={
        <Button asChild variant="secondary">
          <Link to={path.to.deliveryNotesImport}>导入送货单</Link>
        </Button>
      }
      renderContextMenu={renderContextMenu}
      title={t`送货单`}
    />
  );
});

DeliveryNotesTable.displayName = "DeliveryNotesTable";
export default DeliveryNotesTable;
