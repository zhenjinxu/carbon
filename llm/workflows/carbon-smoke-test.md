# Carbon 本地 Smoke Test

> 目的：每次部署后，用固定路径确认核心模块能打开、没有 loader 错误、没有 Application Error。
>
> 默认只测试本地 `localhost:3000`。不要在生产库执行。

## 1. 前置检查

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" http://localhost:3000/health
curl.exe -s -o NUL -w "%{http_code}`n" http://localhost:3002/health
```

两个都必须是 `200`。

如果刚改过代码：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1
```

## 2. 登录

```powershell
agent-browser open "http://localhost:3000/login"
agent-browser snapshot -i
```

使用 `.env.local` 中的 `DEV_BYPASS_EMAIL`，默认：

```text
dev@carbon.local
```

```powershell
agent-browser fill "@e3" "dev@carbon.local"
agent-browser click "@e2"
agent-browser snapshot -i
```

选择：

```text
上海凯迈迪分离技术有限公司
```

## 3. 页面检查

逐个打开并确认：

| 页面 | URL | 必须看到 |
|---|---|---|
| 采购订单 | `/x/purchasing/orders` | 页面标题，无 Application Error |
| 采购需求 | `/x/purchasing/requirements` | 页面标题、分页、筛选 |
| 采购规划 | `/x/purchasing/planning` | 页面标题 |
| 生产工单 | `/x/production/jobs` | 页面标题 |
| 销售订单 | `/x/sales/orders` | 页面标题 |
| 库存数量 | `/x/inventory/quantities` | 页面标题 |

示例：

```powershell
agent-browser open "http://localhost:3000/x/purchasing/requirements"
agent-browser snapshot -i
```

## 4. 失败判定

出现任意一项即失败：

- `Application Error`
- `Failed to load ...`
- `Unexpected Server Error`
- 页面空白且没有正常标题
- 采购需求页面没有分页/筛选控件

## 5. 日志检查

```powershell
docker logs carbon-erp-1 --since 5m 2>&1 |
  Select-String -Pattern "Unexpected Server Error|Failed to load|Cookie length|ECONN|Error:"
```

只允许出现已知的：

```text
No route matches URL "/_vercel/insights/script.js"
```

其他错误需要记录并排查。

## 6. 结果记录

记录：

```text
日期：
构建 hash：
health 3000/3002：
登录：
采购订单：
采购需求：
采购规划：
生产工单：
销售订单：
库存数量：
日志异常：
结论：PASS / FAIL
```
