# zhidao-serverless

知到（zhidao）的后端 API，部署在 Cloudflare Workers 上，数据库使用 Neon PostgreSQL。

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huangkemeng/zhidao-serverless)

## 一键部署

点击页面顶部的 **Deploy to Cloudflare Workers** 按钮，即可把本仓库部署到你自己的 Cloudflare 账号。

Cloudflare 会引导你完成 GitHub 授权、把仓库 fork 一份到你账号下、创建 Worker 并执行首次部署，全程不需要在本地安装 Node.js 或 wrangler。

### 前置准备

三样东西都能免费拿到：

| 需要 | 用途 | 获取方式 |
| --- | --- | --- |
| Cloudflare 账号 | 托管 Worker | [注册](https://dash.cloudflare.com/sign-up) |
| GitHub 账号 | 一键部署会 fork 仓库到你的账号下 | — |
| Neon 数据库 | 存储业务数据 | [一键申请](https://console.neon.tech/signup) |

Neon 申请步骤：

1. 打开 [Neon 控制台](https://console.neon.tech/signup)，用 GitHub 账号一键登录，创建 Project 时选一个离你近的区域
2. 进入 Project，找到 **Connection string** 并复制
3. 连接串请选 **Pooled connection**（主机名带 `-pooler`），并保留结尾的 `?sslmode=require`，形如：

```
postgresql://neondb_owner:xxxx@ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

Workers 使用 Neon 的 HTTP 驱动，走 pooler 连接串可以避免占满数据库连接数。

### 部署后配置环境变量

一键部署不会把数据库地址和密钥写进 Worker，部署完成后需要手动补上，否则所有 `/api/*` 请求都会返回 500。

路径：Cloudflare 控制台 → **Workers & Pages** → `zhidao-serverless` → **Settings** → **Variables and Secrets**，添加：

| 变量名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `DATABASE_URL` | Secret | 是 | 上一步复制的 Neon 连接串，保留 `?sslmode=require` |
| `AUTH_SECRET` | Secret | 生产环境必填 | token 签名密钥，建议用 `openssl rand -base64 32` 生成随机串 |
| `AUTH_EXPIRE_HOURS` | Text | 否 | token 有效期（小时），默认 `720` |

保存后 Cloudflare 会自动发布新版本，不需要重新部署。

配置完成后访问 `https://zhidao-serverless.<你的子域>.workers.dev/swagger`，用注册接口拿到 `token`，点击 **Authorize** 填入即可在线调试。

## 部署注意事项

- **先配环境变量再访问接口**：缺少 `DATABASE_URL` 时任何 `/api/*` 请求都只会返回 500，先按上一节补全再调试
- **建表是懒执行的**：首次收到 `/api/*` 请求时才执行建表迁移，仅仅打开 `/swagger` 不会建表。部署后先调用一次注册或登录接口（Swagger 里执行一次 `/api/auth/register`）触发表结构创建
- **生产环境必须设置 `AUTH_SECRET`**：不设置会回落到默认值 `zhidao-dev-secret`，任何人都能据此伪造 token
- **`workers.dev` 域名在部分网络下无法访问**：需要稳定访问时，在 Cloudflare 控制台为 Worker 绑定自定义域名
- **前端跨域**：`/api/*` 已开启 `Access-Control-Allow-Origin: *`，前端可部署在任意域名下直接调用；如需收紧，改 [src/index.ts](./src/index.ts) 里的 CORS 配置
- **修改代码后重新部署**：一键部署生成的仓库 fork 在你自己的账号下，改动后用 Cloudflare 控制台的 Deploy 按钮（或开启 Git 自动部署）发布；也可以本地 clone 后按下面的命令行方式部署
- **免费额度**：Workers 免费计划每天 10 万次请求；Neon 免费计划有存储与计算时长限制，长时间无流量会自动休眠，首个请求需要等冷启动

## 搭配前端使用

本仓库只提供 HTTP API，界面在另外三个仓库里，任选其一，把接口地址指向你部署好的 Worker 即可：

| 端 | 仓库 | 如何接入 |
| --- | --- | --- |
| 桌面端（Windows / macOS / Linux，Tauri） | [zhidao-desktop](https://github.com/huangkemeng/zhidao-desktop) | 打开「设置 → 接口地址」，填入 Worker 地址，如 `https://zhidao-serverless.<你的子域>.workers.dev` |
| Web 端（React + Vite） | [zhidao-web](https://github.com/huangkemeng/zhidao-web) | 部署该仓库后，在其 Worker 的 **Settings → Variables and Secrets** 里添加运行时变量 `VITE_API_BASE_URL` 指向本 Worker 地址，保存即生效，不需要重新构建 |
| App 端（iOS / Android，Expo） | [zhidao-app](https://github.com/huangkemeng/zhidao-app) | 应用内「我的 → 服务器地址」填入 Worker 地址，也可构建时通过 `EXPO_PUBLIC_API_URL` 注入 |

- 接口地址只填域名和端口，**不带 `/api` 后缀**；本地调试时填 `http://localhost:8787` 即可
- 三端共用同一套账号与数据：在任意一端注册，其余端直接登录就能看到相同的目标与事项
- Web 端推荐部署到 Cloudflare Workers，部署后把运行时变量 `VITE_API_BASE_URL` 指向本 Worker 即可；`/api/*` 的 CORS 已经放开，不需要额外配置
- 想先验证接口是否正常，打开 `<你的 Worker 地址>/swagger` 调一次 `/api/auth/register`

## 功能

- 账号：邮箱注册、登录、修改昵称，token 有效期 30 天
- 目标：增删改查、成员管理（移除成员时可转移待完成事项）；完成状态由阶段与直接事项自动推导
- 阶段：在目标下创建、更新、删除、排序（阶段顺序即路线图）；完成状态由阶段内事项自动推导
- 事项：目标事项、阶段事项、独立事项；状态按 待跟进 → 跟进中 → 已完成 流转（不可跳过跟进中）；支持每日 / 每周 / 每月循环；设了开始时间的事项，开始后未完成会归入今日；支持同一阶段（或目标直挂）内的手动排序（事项顺序即执行序）
- 视图：今日（含未计划池）、日历、团队
- 回顾：按周查看本周完成、仍逾期与进行中的目标（`/api/reviews/week`）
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
  reviews.ts    周回顾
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

## 手动部署（命令行）

不想 fork 仓库、或者需要自己控制部署流程时，可以用 wrangler 在本地部署。首次部署前先登录并配置线上密钥。`.env` 只用于本地开发，不会上传到线上。

```bash
npx wrangler login
npx wrangler secret put DATABASE_URL
npx wrangler secret put AUTH_SECRET
npx wrangler secret put AUTH_EXPIRE_HOURS   # 可选，默认 720
npm run deploy
```

部署成功后输出形如 `https://zhidao-serverless.<你的子域>.workers.dev`。修改代码后再次执行 `npm run deploy` 即可。

## 脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 本地启动 `wrangler dev` |
| `npm run deploy` | 部署到 Cloudflare Workers |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run check` | 类型检查 + 部署预构建（`wrangler deploy --dry-run`） |

## 数据格式约定

- 密码使用 PBKDF2-HMAC-SHA256，120000 次迭代，存储格式为 `pbkdf2$120000$<salt>$<hash>`
- token 由 `base64url(payload).base64url(HMAC-SHA256(payload, AUTH_SECRET))` 组成
- 时间统一按东八区处理

## License

[MIT](./LICENSE)
