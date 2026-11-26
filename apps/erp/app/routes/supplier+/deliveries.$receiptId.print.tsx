import { generateQRCode } from "@carbon/documents/qr";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import {
  getSupplierPortalDeliveryNote,
  getSupplierPortalDeliveryNoteLines,
  getUnitNamesByCode,
  requireSupplierAccount
} from "~/modules/purchasing/supplier-portal.server";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId, supplierId } =
    await requireSupplierAccount(request);
  const { receiptId } = params;

  if (!receiptId) {
    throw new Response("Delivery note not found", { status: 404 });
  }

  const deliveryNote = await getSupplierPortalDeliveryNote(client, {
    receiptId,
    companyId,
    supplierId
  });

  if (deliveryNote.error) {
    throw new Response("Failed to load delivery note", { status: 500 });
  }

  if (!deliveryNote.data) {
    throw new Response("Delivery note not found", { status: 404 });
  }

  const lines = await getSupplierPortalDeliveryNoteLines(client, {
    receiptId: deliveryNote.data.id,
    companyId
  });

  if (lines.error) {
    throw new Response("Failed to load delivery note lines", { status: 500 });
  }

  const unitNames = await getUnitNamesByCode(
    client,
    companyId,
    (lines.data ?? []).map((line) => line.unitOfMeasure)
  );

  const origin = process.env.SUPPLIER_PORTAL_URL || new URL(request.url).origin;
  const deliveryUrl = `${origin}${path.to.supplierPortalDelivery(
    deliveryNote.data.id
  )}`;
  const qrCode = await generateQRCode(deliveryUrl, 12);

  return {
    deliveryNote: deliveryNote.data,
    lines: lines.data ?? [],
    unitNames,
    qrCode,
    deliveryUrl
  };
}

function formatNumber(value: number | null | undefined) {
  return Number(value ?? 0).toLocaleString(undefined, {
    maximumFractionDigits: 4
  });
}

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value)
  );
}

export default function SupplierPortalDeliveryPrintRoute() {
  const { deliveryNote, lines, unitNames, qrCode, deliveryUrl } =
    useLoaderData<typeof loader>();

  const formatUnit = (code: string | null | undefined) =>
    code ? (unitNames[code] ?? code) : "-";

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-5xl flex-col gap-6 bg-white p-8 text-black print:p-0">
      <div className="flex items-start justify-between gap-6 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">送货单</h1>
          <div className="mt-2 text-sm text-neutral-600">
            {deliveryNote.receiptId}
          </div>
          <div className="text-sm text-neutral-600">
            采购订单：{deliveryNote.sourceDocumentReadableId || "-"}
          </div>
        </div>
        <div className="text-right">
          <img
            src={qrCode}
            alt="Delivery note QR code"
            className="ml-auto size-28"
          />
          <div className="mt-2 max-w-56 break-all text-xs text-neutral-500">
            {deliveryUrl}
          </div>
        </div>
      </div>

      <section className="grid gap-4 text-sm sm:grid-cols-3">
        <div>
          <div className="text-xs text-neutral-500">状态</div>
          <div>{deliveryNote.status}</div>
        </div>
        <div>
          <div className="text-xs text-neutral-500">创建日期</div>
          <div>{formatDate(deliveryNote.createdAt)}</div>
        </div>
        <div>
          <div className="text-xs text-neutral-500">送货单号</div>
          <div>{deliveryNote.receiptId}</div>
        </div>
      </section>

      <section>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-y bg-neutral-100 text-left">
              <th className="px-3 py-2">物料编码</th>
              <th className="px-3 py-2">描述</th>
              <th className="px-3 py-2 text-right">本次送货</th>
              <th className="px-3 py-2 text-right">标签</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} className="border-b">
                <td className="px-3 py-2 font-medium">
                  {line.itemReadableId || line.itemId || "-"}
                </td>
                <td className="px-3 py-2 text-neutral-600">
                  {line.description || "-"}
                </td>
                <td className="px-3 py-2 text-right">
                  {formatNumber(line.receivedQuantity)}{" "}
                  {formatUnit(line.unitOfMeasure)}
                </td>
                <td className="px-3 py-2 text-right print:hidden">
                  <Link
                    to={path.to.file.receiptLabelsPdf(deliveryNote.id!, {
                      lineId: line.id ?? undefined
                    })}
                    className="text-blue-600 underline"
                  >
                    打印标签
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="flex justify-end gap-2 print:hidden">
        <Link
          to={path.to.supplierPortalDelivery(deliveryNote.id!)}
          className="rounded-md border px-4 py-2 text-sm"
        >
          返回
        </Link>
        <button
          type="button"
          className="rounded-md bg-black px-4 py-2 text-sm text-white"
          onClick={() => window.print()}
        >
          打印送货单
        </button>
      </div>
    </main>
  );
}
