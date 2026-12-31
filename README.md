# zhidao-serverless

知导（zhidao）的后端 API，部署在 Cloudflare Workers 上。接口从 Go 版 [zhidao-web](../zhidao-web) 迁移而来，路由、请求体、响应结构和错误提示保持一致，数据库使用 Neon PostgreSQL。

线上地址：<https://zhidao-serverless.huangkemeng.workers.dev>

接口文档：<https://zhidao-serverless.huangkemeng.workers.dev/swagger>

## 功能

- 账号：邮箱注册、登录、修改昵称，token 有效期 30 天
- 目标：增删改查、完成与重开、成员管理（移除成员时可转移待完成事项）
- 阶段：在目标下创建、更新、完成、重开、删除
- 事项：目标事项、阶段事项、独立事项；支持每日 / 每周 / 每月循环
- 视图：今日、日历、团队
- 跨域：对 `/api/*` 开启 CORS，前端可部署在不同域名
- 接口文档：`/swagger` 提供 Swagger UI，`/swagger/openapi.json` 提供 OpenAPI 3.0 规范

## 技术栈

- Cloudflare Workers（`wrangler` 4）
- Hono 4 + TypeScript
- Neon PostgreSQL（`@neondatabase/serverless` HTTP 驱动）

## 接口文档

打开 `/swagger`，点击右上角 **Authorize**，填入登录或注册接口返回的 `token` 后即可在线调试。除 `/api/auth/register` 和 `/api/auth/login` 外，请求都需要带：

```
Authorization: Bearer <token>
```

响应中的时间字段为 RFC3339 格式并使用东八区，例如 `2026-12-31T10:00:00+08:00`；请求里的日期可传 `YYYY-MM-DD`，带时分时传 `YYYY-MM-DD HH:MM` 或 `YYYY-MM-DDTHH:MM`。

## 项目结构

```
src/
  index.ts      路由、CORS、鉴权与错误处理
  config.ts     环境变量读取
  db.ts         Neon 连接与建表迁移
  rows.ts       SQL 查询
  account.ts    注册 / 登录 / 个人信息
  auth.ts       密码哈希与 token 签发校验
  goals.ts      目标与阶段
  members.ts    目标成员
  tasks.ts      事项与循环排期
  views.ts      今日 / 日历 / 团队
  core.ts       公共转换与权限校验
  validate.ts   字段校验
  time.ts       日期时间工具
  types.ts      响应类型
  errors.ts     业务错误
  openapi.ts    OpenAPI 规范与 Swagger UI 页面
```

## 本地开发

需要 Node.js 18+、一个 Neon 数据库（[neon.tech](https://neon.tech) 可免费创建）。

```bash
npm install
cp .env.example .env
# 编辑 .env，填入 DATABASE_URL
npm run dev
```

`wrangler dev` 会自动读取项目根目录的 `.env`，默认监听 `http://localhost:8787`。本地启动后访问 `http://localhost:8787/swagger` 即可调试接口。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 是 | Neon PostgreSQL 连接串，保留 `?sslmode=require` |
| `AUTH_SECRET` | 否 | token 签名密钥，不填使用默认值 `zhidao-dev-secret`，生产环境务必单独设置 |
| `AUTH_EXPIRE_HOURS` | 否 | token 有效期（小时），默认 `720`，即 30 天 |

## 数据库

首次处理 `/api/*` 请求时会自动执行建表迁移，不需要手动跑 SQL。建表使用 `CREATE TABLE IF NOT EXISTS`，多个实例同时启动时通过 PostgreSQL advisory lock 避免重复执行。

共 6 张表：`users`、`goals`、`goal_members`、`stages`、`tasks`、`task_occurrences`。

## 部署到 Cloudflare Workers

首次部署前先登录并配置线上密钥。`.env` 只用于本地开发，不会上传到线上。

```bash
npx wrangler login
npx wrangler secret put DATABASE_URL
npx wrangler secret put AUTH_SECRET
npx wrangler secret put AUTH_EXPIRE_HOURS   # 可选，默认 720
npm run deploy
```

部署成功后输出形如 `https://zhidao-serverless.<你的子域>.workers.dev`。修改代码后再次执行 `npm run deploy` 即可。

`workers.dev` 域名在部分网络下无法直接访问，需要稳定访问时可在 Cloudflare 控制台为 Worker 绑定自定义域名。

## 脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 本地启动 `wrangler dev` |
| `npm run deploy` | 部署到 Cloudflare Workers |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run check` | 类型检查 + 部署预构建（`wrangler deploy --dry-run`） |

## 与 Go 版的数据兼容

- 密码使用 PBKDF2-HMAC-SHA256，120000 次迭代，存储格式为 `pbkdf2$120000$<salt>$<hash>`，与 Go 版 `crypto/pbkdf2` 生成的结果互相可校验
- token 由 `base64url(payload).base64url(HMAC-SHA256(payload, AUTH_SECRET))` 组成，Go 版签发的 token 可直接在这里使用，反之亦然
- 时间统一按东八区处理

## License

[MIT](./LICENSE)
