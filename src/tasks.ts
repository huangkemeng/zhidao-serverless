import {
  FreqDaily,
  FreqMonthly,
  FreqWeekly,
  joinWeekdays,
  nullableID,
  parseWeekdays,
  recurrenceOf,
  requireGoalAccess,
  requireStageAccess,
  requireTaskAccess,
  StatusCompleted,
  taskViewToItem,
  TaskDone,
  TaskEnded,
  TaskPending,
} from './core'
import type { App } from './db'
import { queryOne, queryRows } from './db'
import { BadRequest, NotFound } from './errors'
import {
  getTaskRaw,
  getTaskView,
  goalMemberRole,
  type GoalRow,
  type StageRow,
  type TaskRow,
} from './rows'
import { calDateToString, parseDate, todayStr } from './time'
import type { OkResp, Recurrence, TaskItem, TaskResp } from './types'
import {
  datePart,
  normalizeDateTimeField,
  startAfterEnd,
  validateDateField,
  validateDescription,
  validateTitle,
} from './validate'

// ---- 循环日期计算(与 Go 版保持一致) ----

function weekdayOf(d: Date): number {
  const wd = d.getUTCDay()
  return wd === 0 ? 7 : wd
}

function addCalDays(d: Date, n: number): Date {
  const out = new Date(d.getTime())
  out.setUTCDate(out.getUTCDate() + n)
  return out
}

function monthlyCandidate(year: number, monthIndex: number, day: number): Date {
  const last = new Date(0)
  last.setUTCFullYear(year, monthIndex + 1, 0)
  last.setUTCHours(0, 0, 0, 0)
  const lastDay = last.getUTCDate()
  const d = day > lastDay ? lastDay : day
  const out = new Date(0)
  out.setUTCFullYear(year, monthIndex, d)
  out.setUTCHours(0, 0, 0, 0)
  return out
}

function nextAfter(d: Date, rec: Recurrence): Date | null {
  switch (rec.freq) {
    case FreqDaily:
      return addCalDays(d, 1)
    case FreqWeekly: {
      const set = new Set(rec.weekdays)
      if (set.size === 0) return null
      for (let i = 1; i <= 7; i++) {
        const c = addCalDays(d, i)
        if (set.has(weekdayOf(c))) return c
      }
      return null
    }
    case FreqMonthly: {
      if (rec.day < 1 || rec.day > 31) return null
      const y = d.getUTCFullYear()
      const m = d.getUTCMonth()
      const c = monthlyCandidate(y, m, rec.day)
      if (c.getTime() > d.getTime()) return c
      let ny = y
      let nm = m + 1
      if (nm > 12) {
        nm = 0
        ny++
      }
      return monthlyCandidate(ny, nm, rec.day)
    }
    default:
      return null
  }
}

// nextOccurrenceAfter 从 fromDate 起计算严格晚于今天的下一期，跳过中间的逾期期，不补生成。
function nextOccurrenceAfter(fromDate: string, today: string, rec: Recurrence): string | null {
  const from = parseDate(datePart(fromDate))
  const todayDate = parseDate(today)
  if (!from || !todayDate) return null
  let cur = from
  for (let i = 0; i < 5000; i++) {
    const next = nextAfter(cur, rec)
    if (!next) return null
    if (next.getTime() > todayDate.getTime()) return calDateToString(next)
    cur = next
  }
  return null
}

// futureOccurrences 计算 (afterDate, endLimit] 之间的未完成未来期。
export function futureOccurrences(afterDate: string, endLimit: string, rec: Recurrence): string[] {
  const out: string[] = []
  const curStart = parseDate(datePart(afterDate))
  const limit = parseDate(endLimit)
  if (!curStart || !limit) return out
  let cur = curStart
  const recEnd = rec.endDate || ''
  for (let i = 0; i < 5000; i++) {
    const next = nextAfter(cur, rec)
    if (!next || next.getTime() > limit.getTime()) break
    const ds = calDateToString(next)
    if (recEnd !== '' && ds > recEnd) break
    out.push(ds)
    cur = next
  }
  return out
}

export interface RecurrenceInput {
  freq: string
  weekdays: number[]
  day: number
  endDate: string
}

function normalizeRecurrence(rec: RecurrenceInput | null, firstDate: string, today: string): Recurrence {
  if (rec === null) {
    throw BadRequest('请选择循环频率')
  }
  const freq = rec.freq.trim()
  if (freq !== FreqDaily && freq !== FreqWeekly && freq !== FreqMonthly) {
    throw BadRequest('请选择循环频率')
  }
  const out: Recurrence = {
    freq,
    weekdays: [],
    day: 0,
    endDate: rec.endDate.trim(),
  }
  if (freq === FreqWeekly) {
    const valid: number[] = []
    for (const d of rec.weekdays) {
      if (d < 1 || d > 7) {
        throw BadRequest('请至少选择一个星期')
      }
      valid.push(d)
    }
    const joined = joinWeekdays(valid)
    if (joined === '') {
      throw BadRequest('请至少选择一个星期')
    }
    out.weekdays = parseWeekdays(joined)
  } else if (freq === FreqMonthly) {
    if (rec.day < 1 || rec.day > 31) {
      throw BadRequest('请输入 1-31 的日期')
    }
    out.day = rec.day
  }
  if (out.endDate !== '') {
    validateDateField(out.endDate)
    if (out.endDate < today) {
      throw BadRequest('循环结束日期不能早于今天')
    }
    if (out.endDate < datePart(firstDate)) {
      throw BadRequest('循环结束日期不能早于首次日期')
    }
  }
  return out
}

// ---- 公共辅助 ----

async function taskItemByID(app: App, id: string): Promise<TaskItem> {
  const row = await getTaskView(app, id)
  if (!row) {
    throw NotFound('该事项不存在或你无权访问')
  }
  return taskViewToItem(row)
}

async function normalizeAssignee(
  app: App,
  uid: string,
  goalID: string,
  assigneeID: string,
): Promise<string> {
  // 独立事项不属于任何目标，只能由自己负责。
  if (goalID === '') {
    if (assigneeID === '' || assigneeID === uid) {
      return uid
    }
    throw BadRequest('独立事项只能由自己负责')
  }
  let target = assigneeID
  if (target === '') {
    target = uid
  }
  const role = await goalMemberRole(app, goalID, target)
  if (role === null) {
    throw BadRequest('负责人必须是该目标的成员')
  }
  return target
}

interface TaskAssociation {
  goalID: string
  stageID: string
  goal: GoalRow | null
  stage: StageRow | null
}

async function resolveTaskAssociation(
  app: App,
  uid: string,
  goalID: string,
  stageID: string,
): Promise<TaskAssociation> {
  if (stageID !== '') {
    const { stage, goal } = await requireStageAccess(app, uid, stageID)
    return { goalID: goal.id, stageID: stage.id, goal, stage }
  }
  if (goalID === '') {
    // 不关联目标或阶段：独立事项。
    return { goalID: '', stageID: '', goal: null, stage: null }
  }
  const { goal } = await requireGoalAccess(app, uid, goalID)
  return { goalID: goal.id, stageID: '', goal, stage: null }
}

export interface CreateTaskReq {
  goalId: string
  stageId: string
  title: string
  description: string
  assigneeId: string
  startDate: string
  dueDate: string
  isRecurring: boolean
  important: boolean
  urgent: boolean
  recurrence: RecurrenceInput | null
}

export type UpdateTaskReq = CreateTaskReq & { id: string }

export async function CreateTask(app: App, uid: string, req: CreateTaskReq): Promise<TaskResp> {
  const title = validateTitle(req.title, 1, 80, '请输入 1-80 字的事项标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')

  const assoc = await resolveTaskAssociation(app, uid, req.goalId, req.stageId)
  if (assoc.goal && assoc.goal.status === StatusCompleted) {
    throw BadRequest('目标已完成，恢复进行中后才能新增事项')
  }
  if (assoc.stage && assoc.stage.status === StatusCompleted) {
    throw BadRequest('阶段已完成，恢复进行中后才能新增事项')
  }

  const assignee = await normalizeAssignee(app, uid, assoc.goalID, req.assigneeId)
  const startDate = normalizeDateTimeField(req.startDate)
  const dueDate = normalizeDateTimeField(req.dueDate)
  if (dueDate === '') {
    throw BadRequest('请选择结束时间')
  }
  const today = todayStr()
  if (datePart(dueDate) < today) {
    throw BadRequest('结束时间不能早于今天')
  }
  if (req.isRecurring && dueDate.includes('T')) {
    throw BadRequest('循环事项按日期排期，首次日期不能设置时分')
  }
  if (startDate !== '' && startAfterEnd(startDate, dueDate)) {
    throw BadRequest('开始时间不能晚于结束时间')
  }

  let rec: Recurrence = { freq: '', weekdays: [], day: 0, endDate: '' }
  if (req.isRecurring) {
    rec = normalizeRecurrence(req.recurrence, datePart(dueDate), today)
  }
  const id = crypto.randomUUID()
  const weekdays = joinWeekdays(rec.weekdays)
  await queryRows(
    app,
    `INSERT INTO tasks (id, goal_id, stage_id, title, description, assignee_id, start_date, due_date, is_recurring, rec_freq, rec_weekdays, rec_day, rec_end_date, is_important, is_urgent, status)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      id,
      nullableID(assoc.goalID),
      nullableID(assoc.stageID),
      title,
      req.description,
      assignee,
      startDate,
      dueDate,
      req.isRecurring,
      rec.freq,
      weekdays,
      rec.day,
      rec.endDate,
      req.important,
      req.urgent,
      TaskPending,
    ],
  )
  return { task: await taskItemByID(app, id) }
}

export async function UpdateTask(app: App, uid: string, req: UpdateTaskReq): Promise<TaskResp> {
  const { task: old } = await requireTaskAccess(app, uid, req.id)
  const title = validateTitle(req.title, 1, 80, '请输入 1-80 字的事项标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')

  const assoc = await resolveTaskAssociation(app, uid, req.goalId, req.stageId)
  const associationChanged = assoc.goalID !== old.goal_id || assoc.stageID !== old.stage_id
  if (associationChanged) {
    if (assoc.goal && assoc.goal.status === StatusCompleted) {
      throw BadRequest('目标已完成，恢复进行中后才能新增事项')
    }
    if (assoc.stage && assoc.stage.status === StatusCompleted) {
      throw BadRequest('阶段已完成，恢复进行中后才能新增事项')
    }
  }

  const assignee = await normalizeAssignee(app, uid, assoc.goalID, req.assigneeId)
  const startDate = normalizeDateTimeField(req.startDate)
  const dueDate = normalizeDateTimeField(req.dueDate)
  if (dueDate === '') {
    throw BadRequest('请选择结束时间')
  }
  const today = todayStr()
  if (dueDate !== old.due_date && datePart(dueDate) < today) {
    throw BadRequest('结束时间不能早于今天')
  }
  if (req.isRecurring && dueDate.includes('T')) {
    throw BadRequest('循环事项按日期排期，首次日期不能设置时分')
  }
  if (startDate !== '' && startAfterEnd(startDate, dueDate)) {
    throw BadRequest('开始时间不能晚于结束时间')
  }

  let rec: Recurrence = { freq: '', weekdays: [], day: 0, endDate: '' }
  if (req.isRecurring) {
    rec = normalizeRecurrence(req.recurrence, datePart(dueDate), today)
  }
  const weekdays = joinWeekdays(rec.weekdays)
  let status = old.status
  let completedAtKeep = true
  const scheduleChanged =
    dueDate !== old.due_date ||
    old.rec_freq !== rec.freq ||
    old.rec_weekdays !== weekdays ||
    old.rec_day !== rec.day ||
    old.rec_end_date !== rec.endDate
  if (!old.is_recurring && !req.isRecurring) {
    // 保持原状态（待完成/已完成）
  } else if (old.is_recurring !== req.isRecurring) {
    status = TaskPending
    completedAtKeep = false
  } else if (req.isRecurring && scheduleChanged) {
    status = TaskPending
    completedAtKeep = false
  }

  if (completedAtKeep) {
    await queryRows(
      app,
      `UPDATE tasks SET goal_id = $1, stage_id = $2, title = $3, description = $4, assignee_id = $5, start_date = $6, due_date = $7,
			 is_recurring = $8, rec_freq = $9, rec_weekdays = $10, rec_day = $11, rec_end_date = $12, is_important = $13, is_urgent = $14, updated_at = NOW()
			 WHERE id = $15`,
      [
        nullableID(assoc.goalID),
        nullableID(assoc.stageID),
        title,
        req.description,
        assignee,
        startDate,
        dueDate,
        req.isRecurring,
        rec.freq,
        weekdays,
        rec.day,
        rec.endDate,
        req.important,
        req.urgent,
        req.id,
      ],
    )
  } else {
    await queryRows(
      app,
      `UPDATE tasks SET goal_id = $1, stage_id = $2, title = $3, description = $4, assignee_id = $5, start_date = $6, due_date = $7,
			 is_recurring = $8, rec_freq = $9, rec_weekdays = $10, rec_day = $11, rec_end_date = $12, is_important = $13, is_urgent = $14,
			 status = $15, completed_at = NULL, completed_by = NULL, updated_at = NOW()
			 WHERE id = $16`,
      [
        nullableID(assoc.goalID),
        nullableID(assoc.stageID),
        title,
        req.description,
        assignee,
        startDate,
        dueDate,
        req.isRecurring,
        rec.freq,
        weekdays,
        rec.day,
        rec.endDate,
        req.important,
        req.urgent,
        status,
        req.id,
      ],
    )
  }
  return { task: await taskItemByID(app, req.id) }
}

export async function CompleteTask(app: App, uid: string, id: string): Promise<TaskResp> {
  const { task } = await requireTaskAccess(app, uid, id)
  if (!task.is_recurring) {
    if (task.status !== TaskDone) {
      await queryRows(
        app,
        `UPDATE tasks SET status = $1, completed_at = NOW(), completed_by = $2, updated_at = NOW() WHERE id = $3`,
        [TaskDone, uid, id],
      )
    }
    return { task: await taskItemByID(app, id) }
  }

  // 循环事项:锁定任务行 → 记录本次完成 → 推进到下一期或结束循环(原子完成)。
  // 单条 CTE 语句实现与 Go 版事务一致的语义;若期间被并发修改则重新读取后重试。
  let cur: TaskRow = task
  for (let attempt = 0; attempt < 3; attempt++) {
    const today = todayStr()
    const rec = recurrenceOf(cur.rec_freq, cur.rec_weekdays, cur.rec_day, cur.rec_end_date)
    const next = nextOccurrenceAfter(cur.due_date, today, rec)
    const advance = next !== null && (rec.endDate === '' || next <= rec.endDate)
    const res = await queryOne<{ inserted: number; updated: number }>(
      app,
      `WITH cur AS (
         SELECT id, due_date, status FROM tasks
         WHERE id = $1 AND due_date = $7 AND status = 'pending'
         FOR UPDATE
       ), occ AS (
         INSERT INTO task_occurrences (id, task_id, occur_date, completed_at, completed_by)
         SELECT $2, id, due_date, NOW(), $3 FROM cur
         RETURNING id
       ), upd AS (
         UPDATE tasks t SET
           due_date = CASE WHEN $4::boolean THEN $5::text ELSE t.due_date END,
           status = CASE WHEN $4::boolean THEN t.status ELSE $6::text END,
           completed_at = CASE WHEN $4::boolean THEN t.completed_at ELSE NOW() END,
           completed_by = CASE WHEN $4::boolean THEN t.completed_by ELSE $3::text END,
           updated_at = NOW()
         WHERE t.id = $1 AND EXISTS (SELECT 1 FROM occ)
         RETURNING t.id
       )
       SELECT (SELECT COUNT(*)::int FROM occ) AS inserted, (SELECT COUNT(*)::int FROM upd) AS updated`,
      [id, crypto.randomUUID(), uid, advance, advance ? next : '', TaskEnded, cur.due_date],
    )
    if (res && Number(res.inserted) > 0) {
      return { task: await taskItemByID(app, id) }
    }
    const fresh = await getTaskRaw(app, id)
    if (!fresh) {
      throw NotFound('该事项不存在或你无权访问')
    }
    if (fresh.status !== TaskPending) {
      throw BadRequest('循环已结束，无法继续完成')
    }
    cur = fresh
  }
  throw new Error('并发冲突，请重试')
}

export async function UncompleteTask(app: App, uid: string, id: string): Promise<TaskResp> {
  const { task } = await requireTaskAccess(app, uid, id)
  if (!task.is_recurring) {
    if (task.status === TaskDone) {
      await queryRows(
        app,
        `UPDATE tasks SET status = $1, completed_at = NULL, completed_by = NULL, updated_at = NOW() WHERE id = $2`,
        [TaskPending, id],
      )
    }
    return { task: await taskItemByID(app, id) }
  }

  // 循环事项:撤销最近一次完成记录(仅限当天),并把事项恢复到那一期。
  const today = todayStr()
  const res = await queryOne<{ has_latest: number; updated: number }>(
    app,
    `WITH latest AS (
       SELECT id, occur_date, completed_at FROM task_occurrences
       WHERE task_id = $1 ORDER BY completed_at DESC, occur_date DESC LIMIT 1
     ), del AS (
       DELETE FROM task_occurrences o USING latest
       WHERE o.id = latest.id
         AND (latest.completed_at AT TIME ZONE 'Asia/Shanghai')::date = $2::date
       RETURNING o.id, latest.occur_date
     ), upd AS (
       UPDATE tasks t SET due_date = del.occur_date, status = $3::text,
         completed_at = NULL, completed_by = NULL, updated_at = NOW()
       FROM del WHERE t.id = $1
       RETURNING t.id
     )
     SELECT (SELECT COUNT(*)::int FROM latest) AS has_latest, (SELECT COUNT(*)::int FROM upd) AS updated`,
    [id, today, TaskPending],
  )
  if (!res || Number(res.has_latest) === 0) {
    throw BadRequest('暂无可撤销的完成记录')
  }
  if (Number(res.updated) === 0) {
    throw BadRequest('循环事项仅可在完成当天撤销')
  }
  return { task: await taskItemByID(app, id) }
}

export async function EndLoop(app: App, uid: string, id: string): Promise<TaskResp> {
  const { task } = await requireTaskAccess(app, uid, id)
  if (!task.is_recurring) {
    throw BadRequest('仅循环事项可结束循环')
  }
  if (task.status === TaskPending) {
    await queryRows(
      app,
      `UPDATE tasks SET status = $1, completed_at = NOW(), completed_by = $2, updated_at = NOW() WHERE id = $3`,
      [TaskEnded, uid, id],
    )
  }
  return { task: await taskItemByID(app, id) }
}

export async function DeleteTask(app: App, uid: string, id: string): Promise<OkResp> {
  await requireTaskAccess(app, uid, id)
  await queryRows(app, `DELETE FROM tasks WHERE id = $1`, [id])
  return { message: '已删除' }
}
