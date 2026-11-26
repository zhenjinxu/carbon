import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  VStack
} from "@carbon/react";
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import type { JobMaterial } from "~/services/types";
import { path } from "~/utils/path";

export function UnissueMaterialModal({
  material,
  operationId,
  onClose
}: {
  material: JobMaterial;
  operationId: string;
  onClose: () => void;
}) {
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const maxQuantity = Number(material.quantityIssued ?? 0);
  const [quantity, setQuantity] = useState(maxQuantity);
  const isSubmitting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success) {
      onClose();
    }
  }, [fetcher.state, fetcher.data, onClose]);

  return (
    <Modal open onOpenChange={(open) => !open && onClose()}>
      <fetcher.Form method="post" action={path.to.unissue}>
        <ModalContent>
          <ModalHeader>
            <ModalTitle>撤销发放 / 退料</ModalTitle>
            <ModalDescription>
              将已发放的物料退回库存，并冲销对应的工单消耗。
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            <input type="hidden" name="materialId" value={material.id ?? ""} />
            <input type="hidden" name="jobOperationId" value={operationId} />
            <VStack spacing={4}>
              <div className="text-sm">
                <span className="font-medium">
                  {material.itemReadableId ?? material.itemId}
                </span>
                <span className="ml-2 text-muted-foreground">
                  可退数量：{maxQuantity}
                </span>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">
                  退回数量
                </label>
                <Input
                  type="number"
                  name="quantity"
                  min={0}
                  max={maxQuantity}
                  step="any"
                  value={quantity}
                  onChange={(event) => setQuantity(Number(event.target.value))}
                />
              </div>
              {quantity > maxQuantity && (
                <p className="text-sm text-red-600">
                  退回数量不能超过可退数量 {maxQuantity}。
                </p>
              )}
            </VStack>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={onClose} type="button">
              取消
            </Button>
            <Button
              type="submit"
              isDisabled={
                isSubmitting ||
                !Number.isFinite(quantity) ||
                quantity <= 0 ||
                quantity > maxQuantity
              }
            >
              确认退回
            </Button>
          </ModalFooter>
        </ModalContent>
      </fetcher.Form>
    </Modal>
  );
}
