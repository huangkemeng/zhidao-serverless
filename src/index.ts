import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { Login, Me, Register, UpdateMe } from './account'
import { parseToken } from './auth'
import { loadConfig, type Env as WorkerEnv } from './config'
import { createApp, ensureSchema, type App } from './db'
import { AppError, BadRequest, Unauthorized } from './errors'
import {
  CreateGoal,
  CreateStage,
  DeleteGoal,
  DeleteStage,
  GetGoal,
  ListGoals,
  ReorderStages,
  UpdateGoal,
  UpdateStage,
} from './goals'
import { AddMember, RemoveMember } from './members'
import { openapiSpec, swaggerHtml } from './openapi'
import { ReviewWeek } from './reviews'
import {
  CompleteTask,
  CreateTask,
  DeleteTask,
  EndLoop,
  ReorderTasks,
  StartTask,
  UpdateTask,
  type RecurrenceInput,
} from './tasks'
import { Calendar, Team, Today } from './views'

type AppEnv = {
  Bindings: WorkerEnv
  Variables: {
    app: App
    uid: string
  }
}

const app = new Hono<AppEnv>()

// 接口处理超时时间：3 分钟。
const REQUEST_TIMEOUT_MS = 3 * 60 * 1000

// ---- Swagger 文档(无需鉴权) ----

app.get('/swagger', (c) => c.html(swaggerHtml))
app.get('/swagger/', (c) => c.html(swaggerHtml))
app.get('/swagger/openapi.json', (c) => c.json(openapiSpec))

// CORS:前端与 Worker 不同源,需放在鉴权与数据库初始化之前,预检 OPTIONS 直接返回。
app.use(
  '/api/*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  }),
)

// 接口超时控制:超过 3 分钟返回 504。
app.use('/api/*', async (_c, next) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new AppError(504, 'timeout', '请求超时，请重试')),
      REQUEST_TIMEOUT_MS,
    )
  })
  try {
    await Promise.race([next(), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
})

// 初始化配置/数据库连接,并确保表结构已迁移(每个 isolate 只执行一次)。
app.use('/api/*', async (c, next) => {
  const cfg = loadConfig(c.env)
  const appCtx = createApp(cfg)
  await ensureSchema(appCtx)
  c.set('app', appCtx)
  await next()
})

// 校验除登录/注册以外的全部 /api 请求(与 Go 版 AuthMiddleware 行为一致)。
app.use('/api/*', async (c, next) => {
  const path = c.req.path
  if (path === '/api/auth/login' || path === '/api/auth/register') {
    await next()
    return
  }
  const header = c.req.header('authorization') ?? ''
  let token = ''
  if (header.startsWith('Bearer ')) {
    token = header.slice('Bearer '.length).trim()
  }
  const appCtx = c.get('app')
  const uid = token === '' ? null : await parseToken(appCtx.cfg, token)
  if (!uid) {
    return c.json({ code: 'unauthorized', message: '登录已过期，请重新登录' }, 401)
  }
  c.set('uid', uid)
  await next()
})

// ---- 请求解析辅助 ----

async function readBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text()
  if (text.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw BadRequest('请求参数格式不正确')
  }
  if (parsed === null) return {}
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw BadRequest('请求参数格式不正确')
  }
  return parsed as Record<string, unknown>
}

function str(body: Record<string, unknown>, key: string): string {
  const v = body[key]
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw BadRequest('请求参数格式不正确')
  return v
}

function bool(body: Record<string, unknown>, key: string): boolean {
  const v = body[key]
  if (v === undefined || v === null) return false
  if (typeof v !== 'boolean') throw BadRequest('请求参数格式不正确')
  return v
}

function strList(body: Record<string, unknown>, key: string): string[] {
  const v = body[key]
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw BadRequest('请求参数格式不正确')
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string') throw BadRequest('请求参数格式不正确')
    out.push(item)
  }
  return out
}

// 可缺省的布尔参数：未传时取 fallback。
function boolOr(body: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = body[key]
  if (v === undefined || v === null) return fallback
  if (typeof v !== 'boolean') throw BadRequest('请求参数格式不正确')
  return v
}

function recurrenceInput(body: Record<string, unknown>, key: string): RecurrenceInput | null {
  const v = body[key]
  if (v === undefined || v === null) return null
  if (typeof v !== 'object' || Array.isArray(v)) throw BadRequest('请求参数格式不正确')
  const obj = v as Record<string, unknown>
  const freqRaw = obj.freq
  let freq = ''
  if (freqRaw !== undefined && freqRaw !== null) {
    if (typeof freqRaw !== 'string') throw BadRequest('请求参数格式不正确')
    freq = freqRaw
  }
  let weekdays: number[] = []
  const wdRaw = obj.weekdays
  if (wdRaw !== undefined && wdRaw !== null) {
    if (!Array.isArray(wdRaw)) throw BadRequest('请求参数格式不正确')
    weekdays = []
    for (const item of wdRaw) {
      if (typeof item !== 'number' || !Number.isInteger(item)) {
        throw BadRequest('请求参数格式不正确')
      }
      weekdays.push(item)
    }
  }
  let day = 0
  const dayRaw = obj.day
  if (dayRaw !== undefined && dayRaw !== null) {
    if (typeof dayRaw !== 'number' || !Number.isInteger(dayRaw)) {
      throw BadRequest('请求参数格式不正确')
    }
    day = dayRaw
  }
  let endDate = ''
  const endRaw = obj.endDate
  if (endRaw !== undefined && endRaw !== null) {
    if (typeof endRaw !== 'string') throw BadRequest('请求参数格式不正确')
    endDate = endRaw
  }
  return { freq, weekdays, day, endDate }
}

function authCtx(c: Context<AppEnv>): { app: App; uid: string } {
  const uid = c.get('uid')
  if (!uid) {
    throw Unauthorized('登录已过期，请重新登录')
  }
  return { app: c.get('app'), uid }
}

// ---- 认证 ----

app.post('/api/auth/register', async (c) => {
  const b = await readBody(c)
  const resp = await Register(c.get('app'), {
    nickname: str(b, 'nickname'),
    email: str(b, 'email'),
    password: str(b, 'password'),
  })
  return c.json(resp)
})

app.post('/api/auth/login', async (c) => {
  const b = await readBody(c)
  const resp = await Login(c.get('app'), {
    email: str(b, 'email'),
    password: str(b, 'password'),
  })
  return c.json(resp)
})

app.get('/api/me', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await Me(appCtx, uid))
})

app.put('/api/me', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(await UpdateMe(appCtx, uid, str(b, 'nickname')))
})

// ---- 目标 ----

app.get('/api/goals', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await ListGoals(appCtx, uid))
})

app.post('/api/goals', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await CreateGoal(appCtx, uid, {
      title: str(b, 'title'),
      description: str(b, 'description'),
      dueDate: str(b, 'dueDate'),
    }),
  )
})

app.get('/api/goals/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await GetGoal(appCtx, uid, c.req.param('id')))
})

app.put('/api/goals/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await UpdateGoal(appCtx, uid, {
      id: c.req.param('id'),
      title: str(b, 'title'),
      description: str(b, 'description'),
      dueDate: str(b, 'dueDate'),
    }),
  )
})

app.delete('/api/goals/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await DeleteGoal(appCtx, uid, c.req.param('id')))
})

app.post('/api/goals/:id/members', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(await AddMember(appCtx, uid, c.req.param('id'), str(b, 'email')))
})

app.delete('/api/goals/:id/members/:userId', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(
    await RemoveMember(
      appCtx,
      uid,
      c.req.param('id'),
      c.req.param('userId'),
      c.req.query('transferTo') ?? '',
    ),
  )
})

// ---- 阶段 ----

app.post('/api/goals/:id/stages', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await CreateStage(appCtx, uid, {
      goalId: c.req.param('id'),
      title: str(b, 'title'),
      description: str(b, 'description'),
      startDate: str(b, 'startDate'),
      dueDate: str(b, 'dueDate'),
    }),
  )
})

app.post('/api/goals/:id/stages/reorder', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(await ReorderStages(appCtx, uid, c.req.param('id'), { ids: strList(b, 'ids') }))
})

app.put('/api/stages/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await UpdateStage(appCtx, uid, {
      id: c.req.param('id'),
      title: str(b, 'title'),
      description: str(b, 'description'),
      startDate: str(b, 'startDate'),
      dueDate: str(b, 'dueDate'),
    }),
  )
})

app.delete('/api/stages/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await DeleteStage(appCtx, uid, c.req.param('id')))
})

// ---- 事项 ----

app.post('/api/tasks', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await CreateTask(appCtx, uid, {
      goalId: str(b, 'goalId'),
      stageId: str(b, 'stageId'),
      title: str(b, 'title'),
      description: str(b, 'description'),
      assigneeId: str(b, 'assigneeId'),
      startDate: str(b, 'startDate'),
      dueDate: str(b, 'dueDate'),
      isRecurring: bool(b, 'isRecurring'),
      important: boolOr(b, 'important', true),
      urgent: boolOr(b, 'urgent', false),
      recurrence: recurrenceInput(b, 'recurrence'),
    }),
  )
})

app.put('/api/tasks/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(
    await UpdateTask(appCtx, uid, {
      id: c.req.param('id'),
      goalId: str(b, 'goalId'),
      stageId: str(b, 'stageId'),
      title: str(b, 'title'),
      description: str(b, 'description'),
      assigneeId: str(b, 'assigneeId'),
      startDate: str(b, 'startDate'),
      dueDate: str(b, 'dueDate'),
      isRecurring: bool(b, 'isRecurring'),
      important: boolOr(b, 'important', true),
      urgent: boolOr(b, 'urgent', false),
      recurrence: recurrenceInput(b, 'recurrence'),
    }),
  )
})

app.post('/api/tasks/:id/start', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await StartTask(appCtx, uid, c.req.param('id')))
})

app.post('/api/tasks/:id/complete', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await CompleteTask(appCtx, uid, c.req.param('id')))
})

app.post('/api/tasks/:id/end-loop', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await EndLoop(appCtx, uid, c.req.param('id')))
})

app.delete('/api/tasks/:id', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await DeleteTask(appCtx, uid, c.req.param('id')))
})

app.post('/api/tasks/reorder', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  const b = await readBody(c)
  return c.json(await ReorderTasks(appCtx, uid, { ids: strList(b, 'ids') }))
})

// ---- 视图 ----

app.get('/api/today', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await Today(appCtx, uid, c.req.query('scope') ?? ''))
})

app.get('/api/calendar', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(
    await Calendar(appCtx, uid, c.req.query('start') ?? '', c.req.query('end') ?? ''),
  )
})

app.get('/api/team', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await Team(appCtx, uid))
})

app.get('/api/reviews/week', async (c) => {
  const { app: appCtx, uid } = authCtx(c)
  return c.json(await ReviewWeek(appCtx, uid, c.req.query('start') ?? ''))
})

// ---- 统一错误处理 ----

app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json({ code: err.code, message: err.message }, err.status as ContentfulStatusCode)
  }
  console.error('[zhidao-serverless] unexpected error:', err)
  return c.json({ code: 'internal_error', message: '服务器开小差了，请稍后重试' }, 500)
})

export default app
