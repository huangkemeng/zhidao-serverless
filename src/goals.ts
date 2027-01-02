import { buildGoals, requireGoalAccess, requireStageAccess, StatusActive, StatusCompleted } from './core'
import type { App } from './db'
import { queryRows } from './db'
import { BadRequest, Forbidden } from './errors'
import {
  getStageRow,
  latestStageDue,
  latestStageStart,
  listStageRowsForGoal,
  listTaskViewsForGoal,
  nextStageSortOrder,
  syncGoalStatus,
  type StageRow,
} from './rows'
import { formatTime, todayStr, toDate } from './time'
import type { GoalListResp, GoalResp, OkResp, ReorderReq, Stage, StageResp } from './types'
import {
  datePart,
  normalizeDateTimeField,
  startAfterEnd,
  validateDateField,
  validateDescription,
  validateTitle,
} from './validate'

// ---- 目标 ----

export async function ListGoals(app: App, uid: string): Promise<GoalListResp> {
  const goals = await buildGoals(app, uid, '')
  return { goals }
}

export async function GetGoal(app: App, uid: string, id: string): Promise<GoalResp> {
  const goals = await buildGoals(app, uid, id)
  return { goal: goals[0] }
}

export interface CreateGoalReq {
  title: string
  description: string
  dueDate: string
}

export async function CreateGoal(app: App, uid: string, req: CreateGoalReq): Promise<GoalResp> {
  const title = validateTitle(req.title, 1, 50, '请输入 1-50 字的目标标题')
  validateDescription(req.description, 500, '描述不能超过 500 字')
  const dueDate = req.dueDate.trim()
  if (dueDate !== '') {
    validateDateField(dueDate)
    if (dueDate < todayStr()) {
      throw BadRequest('达成时间不能早于今天')
    }
  }
  const id = crypto.randomUUID()
  await queryRows(
    app,
    `WITH g AS (
       INSERT INTO goals (id, title, description, due_date, status, creator_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id
     ), m AS (
       INSERT INTO goal_members (goal_id, user_id, role)
       SELECT id, $6, 'creator' FROM g
       RETURNING goal_id
     )
     SELECT id FROM g`,
    [id, title, req.description, dueDate, StatusActive, uid],
  )
  return GetGoal(app, uid, id)
}

export interface UpdateGoalReq extends CreateGoalReq {
  id: string
}

export async function UpdateGoal(app: App, uid: string, req: UpdateGoalReq): Promise<GoalResp> {
  const { goal: old } = await requireGoalAccess(app, uid, req.id)
  const title = validateTitle(req.title, 1, 50, '请输入 1-50 字的目标标题')
  validateDescription(req.description, 500, '描述不能超过 500 字')
  const dueDate = req.dueDate.trim()
  if (dueDate !== '') {
    validateDateField(dueDate)
    if (dueDate !== old.due_date && dueDate < todayStr()) {
      throw BadRequest('达成时间不能早于今天')
    }
    // 目标达成时间不能早于其下已设置开始/结束时间的阶段
    const stage = await latestStageDue(app, req.id)
    if (stage && dueDate < datePart(stage.due_date)) {
      throw BadRequest(
        `目标达成时间不能早于阶段「${stage.title}」的结束时间（${stage.due_date}）`,
      )
    }
    const stageStart = await latestStageStart(app, req.id)
    if (stageStart && dueDate < datePart(stageStart.start_date)) {
      throw BadRequest(
        `目标达成时间不能早于阶段「${stageStart.title}」的开始时间（${stageStart.start_date}）`,
      )
    }
  }
  await queryRows(
    app,
    `UPDATE goals SET title = $1, description = $2, due_date = $3, updated_at = NOW() WHERE id = $4`,
    [title, req.description, dueDate, req.id],
  )
  return GetGoal(app, uid, req.id)
}

// 目标与阶段的状态由事项自动决定，不再提供手动完成/重开接口。

export async function DeleteGoal(app: App, uid: string, id: string): Promise<OkResp> {
  const { role } = await requireGoalAccess(app, uid, id)
  if (role !== 'creator') {
    throw Forbidden('仅目标创建者可删除目标')
  }
  await queryRows(app, `DELETE FROM goals WHERE id = $1`, [id])
  return { message: '已删除' }
}

// ---- 阶段 ----

// 阶段状态由阶段内事项决定：事项全部完成才算完成，空阶段仍未完成。
async function stageItem(app: App, s: StageRow): Promise<Stage> {
  const taskRows = await listTaskViewsForGoal(app, s.goal_id)
  let done = 0
  let total = 0
  for (const tr of taskRows) {
    if (tr.stage_id !== s.id) continue
    total++
    if (tr.status === 'done' || (tr.is_recurring && tr.status === 'ended')) {
      done++
    }
  }
  const completed = total > 0 && done === total
  const completedAtDate = toDate(s.completed_at)
  return {
    id: s.id,
    goalId: s.goal_id,
    title: s.title,
    description: s.description,
    startDate: s.start_date,
    dueDate: s.due_date,
    status: completed ? StatusCompleted : StatusActive,
    sortOrder: s.sort_order,
    createdAt: formatTime(toDate(s.created_at) ?? new Date(0)),
    completedAt: completed && completedAtDate ? formatTime(completedAtDate) : '',
    progress: { done, total },
    taskCount: total,
  }
}

export interface CreateStageReq {
  goalId: string
  title: string
  description: string
  startDate: string
  dueDate: string
}

export async function CreateStage(app: App, uid: string, req: CreateStageReq): Promise<StageResp> {
  const { goal: g } = await requireGoalAccess(app, uid, req.goalId)
  const title = validateTitle(req.title, 1, 40, '请输入 1-40 字的阶段标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')
  const startDate = normalizeDateTimeField(req.startDate)
  const dueDate = normalizeDateTimeField(req.dueDate)
  if (dueDate !== '') {
    if (datePart(dueDate) < todayStr()) {
      throw BadRequest('结束时间不能早于今天')
    }
    if (g.due_date !== '' && datePart(dueDate) > g.due_date) {
      throw BadRequest(`阶段结束时间不能晚于目标达成时间（${g.due_date}）`)
    }
  }
  if (startDate !== '') {
    if (dueDate !== '' && startAfterEnd(startDate, dueDate)) {
      throw BadRequest('开始时间不能晚于结束时间')
    }
    if (g.due_date !== '' && datePart(startDate) > g.due_date) {
      throw BadRequest(`阶段开始时间不能晚于目标达成时间（${g.due_date}）`)
    }
  }
  const id = crypto.randomUUID()
  const sortOrder = await nextStageSortOrder(app, req.goalId)
  await queryRows(
    app,
    `INSERT INTO stages (id, goal_id, title, description, start_date, due_date, status, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, req.goalId, title, req.description, startDate, dueDate, StatusActive, sortOrder],
  )
  const s = await getStageRow(app, id)
  if (!s) {
    throw new Error('阶段创建失败')
  }
  // 新增空阶段不计入目标完成，但目标总数变了，重算一次保持状态一致。
  await syncGoalStatus(app, req.goalId)
  return { stage: await stageItem(app, s) }
}

export interface UpdateStageReq {
  id: string
  title: string
  description: string
  startDate: string
  dueDate: string
}

export async function UpdateStage(app: App, uid: string, req: UpdateStageReq): Promise<StageResp> {
  const { stage: old, goal: g } = await requireStageAccess(app, uid, req.id)
  const title = validateTitle(req.title, 1, 40, '请输入 1-40 字的阶段标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')
  const startDate = normalizeDateTimeField(req.startDate)
  const dueDate = normalizeDateTimeField(req.dueDate)
  if (dueDate !== '') {
    if (dueDate !== old.due_date && datePart(dueDate) < todayStr()) {
      throw BadRequest('结束时间不能早于今天')
    }
    if (g.due_date !== '' && datePart(dueDate) > g.due_date) {
      throw BadRequest(`阶段结束时间不能晚于目标达成时间（${g.due_date}）`)
    }
  }
  if (startDate !== '') {
    if (dueDate !== '' && startAfterEnd(startDate, dueDate)) {
      throw BadRequest('开始时间不能晚于结束时间')
    }
    if (g.due_date !== '' && datePart(startDate) > g.due_date) {
      throw BadRequest(`阶段开始时间不能晚于目标达成时间（${g.due_date}）`)
    }
  }
  await queryRows(
    app,
    `UPDATE stages SET title = $1, description = $2, start_date = $3, due_date = $4, updated_at = NOW() WHERE id = $5`,
    [title, req.description, startDate, dueDate, req.id],
  )
  const s = await getStageRow(app, req.id)
  if (!s) {
    throw new Error('阶段不存在')
  }
  return { stage: await stageItem(app, s) }
}

export async function DeleteStage(app: App, uid: string, id: string): Promise<OkResp> {
  const { stage } = await requireStageAccess(app, uid, id)
  // tasks.stage_id 为 ON DELETE SET NULL，事项自动改挂到所属目标（未分阶段）
  await queryRows(app, `DELETE FROM stages WHERE id = $1`, [id])
  await syncGoalStatus(app, stage.goal_id)
  return { message: '已删除' }
}

// ---- 阶段顺序 ----

// ReorderStages 按传入顺序重排阶段：ids 必须恰好覆盖目标下全部阶段，按数组顺序赋 1..N。
export async function ReorderStages(
  app: App,
  uid: string,
  goalID: string,
  req: ReorderReq,
): Promise<OkResp> {
  await requireGoalAccess(app, uid, goalID)
  const rows = await listStageRowsForGoal(app, goalID)
  const ids = req.ids
  if (ids.length === 0) {
    return { message: '顺序已保存' }
  }
  const known = new Set(rows.map((s) => s.id))
  if (
    ids.length !== rows.length ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => known.has(id))
  ) {
    throw BadRequest('阶段列表已变化，请刷新后重试')
  }
  const sql = app.sql
  await sql.transaction(
    ids.map((id, i) =>
      sql.query(
        `UPDATE stages SET sort_order = $1, updated_at = NOW() WHERE id = $2 AND goal_id = $3`,
        [i + 1, id, goalID],
      ),
    ),
  )
  return { message: '顺序已保存' }
}
