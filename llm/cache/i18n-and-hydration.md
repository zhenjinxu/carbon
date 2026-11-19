# i18n 与 SSR 水合规则（2026-11-19 验证）

## Lingui 运行时必须注册消息编译器

- `lingui compile` 产出的是**字符串/数组**格式的目录（`packages/locale/locales/<locale>/erp.mjs`），不是编译后的函数。
- 因此运行时必须在 `packages/locale/src/i18n.tsx` 调 `runtime.setMessagesCompiler(compileMessage)`（来自 `@lingui/message-utils/compileMessage`）。
- 漏掉的后果：每条文案都打印 `Uncompiled message detected`（生产容器日志曾累计 5804 条），并且 ICU 插值/复数会被绕过。
- `@lingui/core` 5.9 的 `I18nProps` 没有 `messageCompiler` 字段，只有实例方法 `setMessagesCompiler()`。

## SSR 与水合必须逐字一致

- **不要用 `localeCompare` 比较翻译后的名称来决定列表顺序**：容器的 Node 与浏览器的 zh 排序规则不同。`apps/erp/app/hooks/useModules.tsx` 已改为按稳定的 `key` 排序。
- **日期一律按地点时区格式化**：`TimezoneProvider`（`apps/erp/app/hooks/useTimezone.tsx`）在 `apps/erp/app/routes/x+/_layout.tsx` 里由 `location.timezone` 注入，`useDateFormatter` 把时区传给 `formatDate` / `formatDateTime`（`packages/utils/src/date.ts`）。不要在模块作用域调用 `getLocalTimeZone()`。
- **客户端专属 store 不要参与首帧**：`~/stores/people` 这类只在客户端填充的数据，渲染文本前要等挂载完成（见 `apps/erp/app/components/EmployeeAvatar.tsx`）。

## 构建与提交链路

- 镜像：`docker compose -f docker-compose.full.yml build erp`（Linux 内构建约 2 分钟；Windows 宿主上 `pnpm build:erp` 可能卡住）。
- `.dockerignore` 排除 `packages/locale/locales/**/*.mjs`，但 `turbo.json` 的 `build` 依赖 `//#lingui:compile`，镜像内会重新生成，不会缺目录。
- `.husky/pre-commit`：改动 `.ts/.tsx/.po` 时会跑 `pnpm lingui:check` + `pnpm lingui:clean`，并 `git add packages/locale/locales/**/*.po`；编译产物 `*.js` / `*.mjs` 不会自动加入，会留在工作区。
