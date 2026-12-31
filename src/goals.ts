import {
  buildGoals,
  requireGoalAccess,
  requireStageAccess,
  StatusActive,
  StatusCompleted,
} from './core'
import type { App } from './db'
import { queryRows } from './db'
import { BadRequest, Forbidden } from './errors'
import {
  getStageRow,
  latestStageDue,
  latestStageStart,
  listTaskViewsForGoal,
  type StageRow,
} from './rows'
import { formatTime, todayStr, toDate } from './time'
import type { GoalListResp, GoalResp, OkResp, Stage, StageResp } from './types'
import {
  datePart,
  normalizeDateTimeField,
  startAfterEnd,
  validateDateField,
  validateDescription,
  validateQuadrant,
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
  quadrant: string
  dueDate: string
}

export async function CreateGoal(app: App, uid: string, req: CreateGoalReq): Promise<GoalResp> {
  const title = validateTitle(req.title, 1, 50, '请输入 1-50 字的目标标题')
  validateDescription(req.description, 500, '描述不能超过 500 字')
  const quadrant = req.quadrant === '' ? 'q2' : req.quadrant
  validateQuadrant(quadrant)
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
       INSERT INTO goals (id, title, description, quadrant, due_date, status, creator_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id
     ), m AS (
       INSERT INTO goal_members (goal_id, user_id, role)
       SELECT id, $7, 'creator' FROM g
       RETURNING goal_id
     )
     SELECT id FROM g`,
    [id, title, req.description, quadrant, dueDate, StatusActive, uid],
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
  validateQuadrant(req.quadrant)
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
    `UPDATE goals SET title = $1, description = $2, quadrant = $3, due_date = $4, updated_at = NOW() WHERE id = $5`,
    [title, req.description, req.quadrant, dueDate, req.id],
  )
  return GetGoal(app, uid, req.id)
}

export async function CompleteGoal(app: App, uid: string, id: string): Promise<GoalResp> {
  const { goal: g } = await requireGoalAccess(app, uid, id)
  if (g.status !== StatusCompleted) {
    await queryRows(
      app,
      `UPDATE goals SET status = $1, completed_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [StatusCompleted, id],
    )
  }
  return GetGoal(app, uid, id)
}

export async function ReopenGoal(app: App, uid: string, id: string): Promise<GoalResp> {
  await requireGoalAccess(app, uid, id)
  await queryRows(
    app,
    `UPDATE goals SET status = $1, completed_at = NULL, updated_at = NOW() WHERE id = $2`,
    [StatusActive, id],
  )
  return GetGoal(app, uid, id)
}

export async function DeleteGoal(app: App, uid: string, id: string): Promise<OkResp> {
  const { role } = await requireGoalAccess(app, uid, id)
  if (role !== 'creator') {
    throw Forbidden('仅目标创建者可删除目标')
  }
  await queryRows(app, `DELETE FROM goals WHERE id = $1`, [id])
  return { message: '已删除' }
}

// ---- 阶段 ----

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
  const completedAtDate = toDate(s.completed_at)
  return {
    id: s.id,
    goalId: s.goal_id,
    title: s.title,
    description: s.description,
    quadrant: s.quadrant,
    startDate: s.start_date,
    dueDate: s.due_date,
    status: s.status,
    createdAt: formatTime(toDate(s.created_at) ?? new Date(0)),
    completedAt: completedAtDate ? formatTime(completedAtDate) : '',
    progress: { done, total },
    taskCount: total,
  }
}

export interface CreateStageReq {
  goalId: string
  title: string
  description: string
  quadrant: string
  startDate: string
  dueDate: string
}

export async function CreateStage(app: App, uid: string, req: CreateStageReq): Promise<StageResp> {
  const { goal: g } = await requireGoalAccess(app, uid, req.goalId)
  if (g.status === StatusCompleted) {
    throw BadRequest('目标已完成，恢复进行中后才能新增阶段')
  }
  const title = validateTitle(req.title, 1, 40, '请输入 1-40 字的阶段标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')
  const quadrant = req.quadrant === '' ? g.quadrant : req.quadrant
  validateQuadrant(quadrant)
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
  await queryRows(
    app,
    `INSERT INTO stages (id, goal_id, title, description, quadrant, start_date, due_date, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, req.goalId, title, req.description, quadrant, startDate, dueDate, StatusActive],
  )
  const s = await getStageRow(app, id)
  if (!s) {
    throw new Error('阶段创建失败')
  }
  return { stage: await stageItem(app, s) }
}

export interface UpdateStageReq {
  id: string
  title: string
  description: string
  quadrant: string
  startDate: string
  dueDate: string
}

export async function UpdateStage(app: App, uid: string, req: UpdateStageReq): Promise<StageResp> {
  const { stage: old, goal: g } = await requireStageAccess(app, uid, req.id)
  const title = validateTitle(req.title, 1, 40, '请输入 1-40 字的阶段标题')
  validateDescription(req.description, 300, '描述不能超过 300 字')
  validateQuadrant(req.quadrant)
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
    `UPDATE stages SET title = $1, description = $2, quadrant = $3, start_date = $4, due_date = $5, updated_at = NOW() WHERE id = $6`,
    [title, req.description, req.quadrant, startDate, dueDate, req.id],
  )
  const s = await getStageRow(app, req.id)
  if (!s) {
    throw new Error('阶段不存在')
  }
  return { stage: await stageItem(app, s) }
}

export async function CompleteStage(app: App, uid: string, id: string): Promise<StageResp> {
  const { stage: s } = await requireStageAccess(app, uid, id)
  if (s.status !== StatusCompleted) {
    await queryRows(
      app,
      `UPDATE stages SET status = $1, completed_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [StatusCompleted, id],
    )
  }
  const updated = await getStageRow(app, id)
  if (!updated) {
    throw new Error('阶段不存在')
  }
  return { stage: await stageItem(app, updated) }
}

export async function ReopenStage(app: App, uid: string, id: string): Promise<StageResp> {
  await requireStageAccess(app, uid, id)
  await queryRows(
    app,
    `UPDATE stages SET status = $1, completed_at = NULL, updated_at = NOW() WHERE id = $2`,
    [StatusActive, id],
  )
  const updated = await getStageRow(app, id)
  if (!updated) {
    throw new Error('阶段不存在')
  }
  return { stage: await stageItem(app, updated) }
}

export async function DeleteStage(app: App, uid: string, id: string): Promise<OkResp> {
  await requireStageAccess(app, uid, id)
  // tasks.stage_id 为 ON DELETE SET NULL，事项自动改挂到所属目标（未分阶段）
  await queryRows(app, `DELETE FROM stages WHERE id = $1`, [id])
  return { message: '已删除' }
}
