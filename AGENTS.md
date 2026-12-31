# AGENTS.md — zhidao-serverless 编码规范

本文件约束在本仓库写代码的 AI/人。所有新代码必须沿用下述既有 pattern；与既有代码冲突时，先看 `src/` 里同类实现的写法，不要自创分层、自创错误格式、自引依赖。

## 1. 技术栈与硬约束

- Cloudflare Workers（`wrangler` 4，`compatibility_flags = ["nodejs_compat"]`）+ Hono 4 + TypeScript（`strict: true`，`moduleResolution: Bundler`，ESM）
- 数据库 Neon PostgreSQL，仅用 `@neondatabase/serverless` HTTP 驱动；没有 ORM、没有连接池
- 运行时是 Workers：不要 import Node 内置模块（唯一例外 `node:crypto`，见 [node-crypto.d.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/node-crypto.d.ts)），不要用 `fs`/`path`/`process`
- 依赖只有三个：`hono`、`@neondatabase/serverless`、`@noble/hashes`。**新增依赖前必须有明确理由**
- 无测试框架，验证手段只有 `npm run typecheck` 与 `npm run check`

## 2. 分层与职责（不可越界）

```
index.ts   路由、CORS、超时、鉴权、错误出口（只做 HTTP 适配）
业务模块   account.ts / goals.ts / tasks.ts / members.ts / views.ts（校验 + 权限 + 编排）
rows.ts    SQL 查询，返回 Row 接口
db.ts      Neon 连接、queryRows/queryOne、建表迁移
core.ts    跨模块的转换与权限校验（buildGoal / taskViewToItem / requireXxxAccess）
```

- **路由层**（[index.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/index.ts)）只允许：取 body/query/path → 调业务函数 → `c.json(...)`。禁止在路由里写 SQL、写业务校验、写错误分支
- 路由 handler 固定三行范式：

```ts
app.post('/api/goals', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(await CreateGoal(appCtx, uid, { title: str(b, 'title'), description: str(b, 'description'), dueDate: str(b, 'dueDate') }))
})
```

- **业务层**函数签名固定为 `(app: App, uid: string, ...) => Promise<XxxResp>`，导出 PascalCase 名（`Register`、`ListGoals`、`CreateTask`、`CompleteTask`…）
- 业务层只通过 `rows.ts` 取数据。唯一例外：需要在**单条语句内原子完成**的写入可以内联 CTE（见 [goals.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/goals.ts#L58-L73) `CreateGoal`、[tasks.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/tasks.ts#L450-L472) `CompleteTask`）
- 多语句原子性用 `app.sql.transaction([...])`（见 [members.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/members.ts#L69-L76)）
- `rows.ts` 函数名：`getXxxRow` / `listXxxRows…` / `xxxByYyy`，签名 `(app: App, ...) => Promise<Row | null>` 或 `Promise<Row[]>`
- 支持"按 id 取单个 or 全量"的双模式时沿用 `buildGoals(app, uid, onlyGoalID)` 的写法（空串 = 全量）

## 3. 命名与类型

- 数据库列 = `rows.ts` 的 Row 字段，**snake_case**；对外响应 = `types.ts` 接口，**camelCase**
- 域常量用 PascalCase 前缀区分：`StatusActive`、`StatusCompleted`、`TaskPending`、`TaskDone`、`TaskEnded`、`FreqDaily`…（定义在 [core.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/core.ts)）；环境/配置常量用 SCREAMING_CASE（`TOKEN_EXPIRE_DAYS`）
- 请求类型 `XxxReq`，更新请求复用创建请求：`export type UpdateGoalReq = CreateGoalReq & { id: string }`
- 响应类型成对出现于 [types.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/types.ts)：单体 `XxxResp`、列表 `XxxListResp`、通用 `OkResp`

## 4. 错误处理

- 只 `throw` [errors.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/errors.ts) 的工厂：`BadRequest / Unauthorized / Forbidden / NotFound / Conflict`
- 状态码语义：400 参数或业务规则不满足；401 未登录/过期；403 **仅**用于角色不足（如非 creator 删目标、管成员）；404 资源不存在
- **"不存在"与"无权访问"一律合并为 404**，文案统一 `该目标不存在或你无权访问` / `该阶段…` / `该事项…`，避免泄露资源是否存在
- 错误文案：面向用户的中文短句，不出现英文、字段名、堆栈，结尾不加句号
- 业务层不要 try/catch 吞异常。只在两处 try：重新包装为业务错误（`requireStageAccess` catch 后转 404）、判断唯一键冲突（`isDuplicateError`）
- 未预期异常交给 [index.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/index.ts#L432-L438) 的 `onError`，日志格式 `console.error('[zhidao-serverless] unexpected error:', err)`
- 错误响应体固定 `{ code, message }`

## 5. 输入校验

- 全部校验函数集中在 [validate.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/validate.ts)，在**业务层**调用，路由层只做类型读取（`str` / `bool` / `boolOr` / `recurrenceInput`）
- 长度校验区分语义：用户可见字符数用 `runeLen`，存储字节上限用 `byteLen`
- 校验函数两种形态：返回值（`validateTitle` 返回 trim 后字符串）与 void（`validatePassword`、`validateDescription`）；新校验沿用这两种
- 日期输入归一：请求可传 `YYYY-MM-DD`、`YYYY-MM-DD HH:MM`、`YYYY-MM-DDTHH:MM`，入库前必须过 `normalizeDateTimeField`，统一为 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:MM`
- 只比较"哪一天"时用 `datePart`，不要 `slice(0,10)` 硬编码
- 空字符串是合法业务值（表示"未设置"），校验函数对空串的放行/拒绝规则要与同字段既有实现一致

## 6. 时间处理

- 只用 [time.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/time.ts)。**禁止** `toISOString`、`toLocaleString`、日期库、`new Date('YYYY-MM-DD')`
- 固定东八区（CST +08:00），与 Go 版 `time.FixedZone("CST", 8*3600)` 一致
- 响应时间字段用 `formatTime()` → RFC3339 `2026-12-31T10:00:00+08:00`
- 时间字段没有值时输出 `''`，不要输出 `null`（响应类型里也是 `string`）
- DB 返回的 `timestamptz` 一律经 `toDate()` 转 Date 再格式化；"取不到的默认值"统一写 `formatTime(toDate(x) ?? new Date(0))` 或 `''`

## 7. 数据库与 SQL

- 空值语义：**TEXT 列用 `''` 表示空**，不用 NULL；`tasks.goal_id` / `tasks.stage_id` / `tasks.completed_by` 允许 NULL，读取时在 SQL 里 `COALESCE(col, '') AS col`
- 写入时用 `nullableID('')` 把空串转 NULL
- 迁移只**追加**到 [db.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/db.ts) 的 `schemaStatements`，且只能写幂等语句：`CREATE TABLE IF NOT EXISTS`、`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`、`CREATE INDEX IF NOT EXISTS`。不修改/删除已有语句
- 主键用 `crypto.randomUUID()` 在应用层生成，SQL 不用 `gen_random_uuid()`
- 每条 UPDATE 必须带 `updated_at = NOW()`
- 列清单复用 `goalCols` / `stageCols` / `taskCols` / `taskViewSelect`；新增字段先改这些常量，再改 Row 接口
- 全部参数化 `$1..$n`，禁止模板字符串拼值
- 查询返回计数时用 `COUNT(*)::int`，避免 pg 把 bigint 返回成字符串

## 8. 权限与业务规则

- 权限校验只走 [core.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/core.ts)：`requireGoalAccess` / `requireStageAccess` / `requireTaskAccess`。不要在业务函数里手写 `goalMemberRole` 判断（除非像 `AddMember` 那样需要区分 "creator" 角色）
- `role === 'creator'` 才可：删除目标、增删成员
- 独立事项（`goal_id === ''`）只有 `assignee_id === uid` 可读写
- 目标/阶段已完成（`StatusCompleted`）时禁止新增阶段与事项
- 循环事项的排期计算只在 [tasks.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/tasks.ts#L40-L129) 内实现（`nextAfter` / `nextOccurrenceAfter` / `futureOccurrences`），其他模块复用导出函数，不要另写一套
- "完成"的事务语义、撤销窗口、结束循环等规则改动前，先确认与 Go 版行为一致

## 9. 响应约定

- 成功直接 `c.json(resp)`，不套 `{ data: ... }` envelope
- 删除成功统一 `{ message: '已删除' }`；带副作用的操作用说明性文案（`已移除成员并转移 3 条事项`）
- 写操作返回**重新读取的完整对象**：先写库，再调 `GetXxx` / `getXxxRow` + 转换函数，不要手工拼装返回值
- Row → 响应对象的转换放在 `core.ts`（`toTypesUser`、`taskViewToItem`、`buildGoal`），业务模块不重复写映射

## 10. 接口文档同步

增删改任何 `/api/*` 路由，必须同步：

1. [openapi.ts](file:///d:/我的/MyCodes/zhidao/zhidao-serverless/src/openapi.ts) 的 `paths` 与 `components.schemas`（沿用 `ok` / `errResp` / `commonErrors` / `reqBody` / `pathId` 辅助函数）
2. `README.md` 的「功能」「项目结构」段落（仅当新增模块或功能）

## 11. 注释与代码风格

- 缩进 2 空格，**不写分号**，字符串用单引号，行宽约 100
- 注释用中文，只解释"为什么/与 Go 版的对应关系"，不解释代码字面含义
- 区块分隔注释沿用 `// ---- 目标 ----` 形式
- 仅在需要时写注释；不要为一次性逻辑额外抽工具函数

## 12. 提交前检查

```bash
npm run typecheck   # tsc --noEmit
npm run check       # tsc --noEmit && wrangler deploy --dry-run
```

## 13. 明确禁止

- 引入 ORM / zod / axios / dayjs 等新依赖
- 在 Workers 里用 Node 内置模块、DB 长连接、本地缓存代替 DB
- 在路由层写业务逻辑，或在业务层直接拼 SQL 绕过 `rows.ts`
- 用 `null` 表达"未设置"的字符串字段，或响应里返回 `null` 时间
- 改坏与 Go 版的数据兼容：PBKDF2 120000 次 + `pbkdf2$120000$salt$hash` 格式、`base64url(payload).base64url(HMAC-SHA256)` token、东八区时间、空串空值语义
- 留下 `console.log` 调试代码（错误日志用 `console.error`）
