import type { App } from './db'
import { NotFound } from './errors'
import {
  getGoalRow,
  getStageRow,
  getTaskRaw,
  goalMemberRole,
  listGoalMemberRows,
  listGoalRowsForUser,
  listStageRowsForGoal,
  listTaskViewsForGoal,
  type GoalRow,
  type StageRow,
  type TaskRow,
  type TaskViewRow,
  type UserLiteRow,
  type UserRow,
} from './rows'
import { formatTime, todayStr, toDate } from './time'
import type { Goal, Progress, Recurrence, Stage, TaskItem, User } from './types'
import { datePart } from './validate'

// 四象限只属于事项：由「重要」「紧急」两个勾选推导，不再单独存储象限值。
export function quadrantOf(important: boolean, urgent: boolean): string {
  if (important && urgent) return 'q1' // 重要且紧急
  if (important) return 'q2' // 重要不紧急
  if (urgent) return 'q3' // 紧急不重要
  return 'q4' // 不重要不紧急
}

export const StatusActive = 'active'
export const StatusCompleted = 'completed'

export const TaskPending = 'pending' // 待跟进
export const TaskDoing = 'doing' // 跟进中
export const TaskDone = 'done' // 已完成
export const TaskEnded = 'ended' // 循环已结束

export const FreqDaily = 'daily'
export const FreqWeekly = 'weekly'
export const FreqMonthly = 'monthly'

export function toTypesUser(u: UserRow | UserLiteRow): User {
  return {
    id: u.id,
    nickname: u.nickname,
    email: u.email,
    createdAt: formatTime(toDate(u.created_at) ?? new Date(0)),
  }
}

export function parseWeekdays(s: string): number[] {
  const out: number[] = []
  if (s.trim() === '') return out
  for (const raw of s.split(',')) {
    const p = raw.trim()
    if (p === '') continue
    if (/^[+-]?\d+$/.test(p)) {
      out.push(Number(p))
    }
  }
  out.sort((a, b) => a - b)
  return out
}

export function joinWeekdays(days: number[]): string {
  if (days.length === 0) return ''
  const seen = new Set<number>()
  const clean: number[] = []
  for (const d of days) {
    if (d >= 1 && d <= 7 && !seen.has(d)) {
      seen.add(d)
      clean.push(d)
    }
  }
  clean.sort((a, b) => a - b)
  return clean.join(',')
}

export function recurrenceOf(freq: string, weekdays: string, day: number, endDate: string): Recurrence {
  return {
    freq,
    weekdays: parseWeekdays(weekdays),
    day,
    endDate,
  }
}

export function taskViewToItem(row: TaskViewRow): TaskItem {
  const today = todayStr()
  let rec = recurrenceOf(row.rec_freq, row.rec_weekdays, row.rec_day, row.rec_end_date)
  if (!row.is_recurring) {
    rec = { freq: '', weekdays: [], day: 0, endDate: '' }
  }
  const completedAtDate = toDate(row.completed_at)
  const completedAt = completedAtDate ? formatTime(completedAtDate) : ''
  const completed = row.status === TaskDone || (row.is_recurring && row.status === TaskEnded)
  const open = row.status === TaskPending || row.status === TaskDoing
  const overdue = open && datePart(row.due_date) < today
  return {
    id: row.id,
    key: `${row.id}:${datePart(row.due_date)}`,
    goalId: row.goal_id,
    goalTitle: row.goal_title,
    stageId: row.stage_id,
    stageTitle: row.stage_title,
    title: row.title,
    description: row.description,
    assigneeId: row.assignee_id,
    assigneeName: row.assignee_name,
    startDate: row.start_date,
    dueDate: row.due_date,
    isRecurring: row.is_recurring,
    recurrence: rec,
    important: row.is_important,
    urgent: row.is_urgent,
    quadrant: quadrantOf(row.is_important, row.is_urgent),
    status: row.status,
    sortOrder: row.sort_order,
    completed,
    overdue,
    completedAt,
    completedBy: row.completed_by,
    completedByName: row.completed_by_name,
    occurDate: row.due_date,
    createdAt: formatTime(toDate(row.created_at) ?? new Date(0)),
  }
}

export async function buildGoal(app: App, g: GoalRow): Promise<Goal> {
  const stageRows = await listStageRowsForGoal(app, g.id)
  const memberRows = await listGoalMemberRows(app, g.id)
  const taskRows = await listTaskViewsForGoal(app, g.id)

  const tasks: TaskItem[] = []
  const stageDone = new Map<string, number>()
  const stageTotal = new Map<string, number>()
  let directDone = 0
  let directTotal = 0
  for (const tr of taskRows) {
    tasks.push(taskViewToItem(tr))
    const done = tr.status === TaskDone || (tr.is_recurring && tr.status === TaskEnded)
    if (tr.stage_id !== '') {
      stageTotal.set(tr.stage_id, (stageTotal.get(tr.stage_id) ?? 0) + 1)
      if (done) stageDone.set(tr.stage_id, (stageDone.get(tr.stage_id) ?? 0) + 1)
    } else {
      // 直接关联目标的事项：完成一个，目标进度 +1。
      directTotal++
      if (done) directDone++
    }
  }

  // 目标进度 = 阶段 + 直接关联目标的事项：阶段内事项全部完成才算该阶段完成，空阶段只计入总数。
  let goalDone = directDone
  const goalTotal = directTotal + stageRows.length
  const stages: Stage[] = stageRows.map((sr) => {
    const total = stageTotal.get(sr.id) ?? 0
    const done = stageDone.get(sr.id) ?? 0
    const completed = total > 0 && done === total
    if (completed) goalDone++
    const completedAtDate = toDate(sr.completed_at)
    return {
      id: sr.id,
      goalId: sr.goal_id,
      title: sr.title,
      description: sr.description,
      startDate: sr.start_date,
      dueDate: sr.due_date,
      status: completed ? StatusCompleted : StatusActive,
      sortOrder: sr.sort_order,
      createdAt: formatTime(toDate(sr.created_at) ?? new Date(0)),
      completedAt: completed && completedAtDate ? formatTime(completedAtDate) : '',
      progress: { done, total },
      taskCount: total,
    }
  })

  const members: User[] = memberRows.map(toTypesUser)

  const goalCompleted = goalTotal > 0 && goalDone === goalTotal
  const completedAtDate = toDate(g.completed_at)
  const progress: Progress = { done: goalDone, total: goalTotal }
  return {
    id: g.id,
    title: g.title,
    description: g.description,
    dueDate: g.due_date,
    status: goalCompleted ? StatusCompleted : StatusActive,
    creatorId: g.creator_id,
    createdAt: formatTime(toDate(g.created_at) ?? new Date(0)),
    completedAt: goalCompleted && completedAtDate ? formatTime(completedAtDate) : '',
    shared: members.length >= 2,
    members,
    stages,
    progress,
    taskCount: tasks.length,
    tasks,
  }
}

export async function buildGoals(app: App, uid: string, onlyGoalID: string): Promise<Goal[]> {
  let rows: GoalRow[]
  if (onlyGoalID !== '') {
    const g = await getGoalRow(app, onlyGoalID)
    if (!g) {
      throw NotFound('该目标不存在或你无权访问')
    }
    const role = await goalMemberRole(app, onlyGoalID, uid)
    if (role === null) {
      throw NotFound('该目标不存在或你无权访问')
    }
    rows = [g]
  } else {
    rows = await listGoalRowsForUser(app, uid)
  }
  const goals: Goal[] = []
  for (const g of rows) {
    goals.push(await buildGoal(app, g))
  }
  return goals
}

export interface GoalAccess {
  goal: GoalRow
  role: string
}

export async function requireGoalAccess(app: App, uid: string, goalID: string): Promise<GoalAccess> {
  const g = await getGoalRow(app, goalID)
  if (!g) {
    throw NotFound('该目标不存在或你无权访问')
  }
  const role = await goalMemberRole(app, goalID, uid)
  if (role === null) {
    throw NotFound('该目标不存在或你无权访问')
  }
  return { goal: g, role }
}

export async function requireStageAccess(
  app: App,
  uid: string,
  stageID: string,
): Promise<{ stage: StageRow; goal: GoalRow }> {
  const s = await getStageRow(app, stageID)
  if (!s) {
    throw NotFound('该阶段不存在或你无权访问')
  }
  try {
    const { goal } = await requireGoalAccess(app, uid, s.goal_id)
    return { stage: s, goal }
  } catch {
    throw NotFound('该阶段不存在或你无权访问')
  }
}

export async function requireTaskAccess(
  app: App,
  uid: string,
  taskID: string,
): Promise<{ task: TaskRow; goal: GoalRow | null }> {
  const t = await getTaskRaw(app, taskID)
  if (!t) {
    throw NotFound('该事项不存在或你无权访问')
  }
  // 独立事项(未关联目标)仅负责人可见可操作。
  if (t.goal_id === '') {
    if (t.assignee_id !== uid) {
      throw NotFound('该事项不存在或你无权访问')
    }
    return { task: t, goal: null }
  }
  try {
    const { goal } = await requireGoalAccess(app, uid, t.goal_id)
    return { task: t, goal }
  } catch {
    throw NotFound('该事项不存在或你无权访问')
  }
}

export function nullableID(id: string): string | null {
  return id === '' ? null : id
}
