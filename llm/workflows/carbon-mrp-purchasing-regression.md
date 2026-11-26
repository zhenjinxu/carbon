# Carbon MRP / 采购需求回归流程

> 目的：固定验证“销售订单 → 生产工单 → MRP → 采购需求 → 拆分供应商 → 采购订单”的完整链路。
>
> 只在本地测试库执行；执行前必须备份。

## 1. 清空测试数据

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File scripts/reset-company-test-data.ps1 `
  -CompanyId GLeZMYSjGxBgi4khBU4bAd -Apply
```

该脚本会备份数据库，并清理：

- 采购订单、销售订单、生产工单；
- 采购需求、MRP 分配、MRP trace；
- 库存台账；
- 计划快照 `demandActual/demandForecast/supplyActual/supplyForecast`；
- 相关单号序列。

## 2. 创建销售订单和生产工单

手动或通过测试数据创建：

```text
1 个销售订单（带至少 2 个物料）
→ 从销售订单生成 1 个生产工单
```

记录：

```text
SO 单号：
J 单号：
```

## 3. 执行 MRP 展开

打开：

```text
生产 → 工作 → 工单 → 材料 → MRP 展开/建单
```

验证：

- 不再直接生成采购订单；
- 生成采购需求；
- 每条需求带 `jobId/jobMaterialId`；
- 每条需求能追到生产单和源销售单。

## 4. 检查采购需求

打开：

```text
采购 → 管理 → 采购需求
```

验证：

- 分页存在；
- 生产单/销售单列有值；
- 过滤条件可用；
- 需求状态为 `Open`。

SQL 抽查：

```sql
SELECT "requirementId", "jobId", "jobMaterialId", quantity, status
FROM "purchaseRequirement"
WHERE "companyId" = 'GLeZMYSjGxBgi4khBU4bAd'
ORDER BY "createdAt" DESC
LIMIT 20;
```

## 5. 拆分同一需求给两个供应商

在采购需求页：

1. 勾选一条需求；
2. 在“已选分配行”中拆分；
3. 第一行供应商 A，数量 X；
4. 第二行供应商 B，数量 Y；
5. 确保 X + Y <= 未分配数量；
6. 生成采购订单。

验证：

- 生成两张 PO；
- 原需求总分配数量正确；
- 需求状态从 `Open` → `Partially Ordered` 或 `Ordered`；
- 不能超额分配。

SQL：

```sql
SELECT po."purchaseOrderId", po.status, pol."purchaseQuantity",
       a."requirementId", a.quantity
FROM "purchaseOrder" po
JOIN "purchaseOrderLine" pol ON pol."purchaseOrderId" = po.id
JOIN "purchaseRequirementAllocation" a ON a."purchaseOrderLineId" = pol.id
WHERE po."companyId" = 'GLeZMYSjGxBgi4khBU4bAd'
ORDER BY po."createdAt" DESC;
```

## 6. 验证 Draft/Rejected PO 不作为供给

1. 把一张 PO 改为 `Draft` 或 `Rejected`；
2. 检查 `mrpAllocation` 中该 PO 的 active 分配已释放；
3. 检查该需求恢复可采购；
4. 检查采购订单来源仍显示历史工单/销售单，不因释放变成“手动”。

```sql
SELECT po."purchaseOrderId", po.status, count(a.id) AS active_allocations
FROM "purchaseOrder" po
LEFT JOIN "purchaseOrderLine" pol ON pol."purchaseOrderId" = po.id
LEFT JOIN "mrpAllocation" a
  ON a."sourceId" = pol.id
 AND a."sourceType" = 'Purchase Order'
 AND a."status" IN ('Open', 'Partially Consumed')
WHERE po."companyId" = 'GLeZMYSjGxBgi4khBU4bAd'
GROUP BY po."purchaseOrderId", po.status;
```

## 7. 运行完整性检查

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File scripts/verify-mrp-purchasing.ps1 `
  -CompanyId GLeZMYSjGxBgi4khBU4bAd
```

必须通过。

## 8. 结果记录

```text
SO：
J：
需求数量：
拆分供应商/数量：
PO：
Draft/Rejected 释放：
来源追溯：
完整性检查：
构建 hash：
结论：PASS / FAIL
```
