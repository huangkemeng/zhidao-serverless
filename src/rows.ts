import type { App } from './db'
import { queryOne, queryRows } from './db'

export type Timestamp = Date | string

export interface UserRow {
  id: string
  nickname: string
  email: string
  password_hash: string
  created_at: Timestamp
}

export interface UserLiteRow {
  id: string
  nickname: string
  email: string
  created_at: Timestamp
}

export interface GoalRow {
  id: string
  title: string
  description: string
  quadrant: string
  due_date: string
  status: string
  creator_id: string
  created_at: Timestamp
  updated_at: Timestamp
  completed_at: Timestamp | null
}

export interface StageRow {
  id: string
  goal_id: string
  title: string
  description: string
  quadrant: string
  start_date: string
  due_date: string
  status: string
  sort_order: number
  created_at: Timestamp
  updated_at: Timestamp
  completed_at: Timestamp | null
}

export interface TaskRow {
  id: string
  goal_id: string
  stage_id: string
  title: string
  description: string
  assignee_id: string
  start_date: string
  due_date: string
  is_recurring: boolean
  rec_freq: string
  rec_weekdays: string
  rec_day: number
  rec_end_date: string
  is_important: boolean
  is_urgent: boolean
  status: string
  sort_order: number
  completed_by: string
  completed_at: Timestamp | null
  created_at: Timestamp
  updated_at: Timestamp
}

export interface TaskViewRow {
  id: string
  goal_id: string
  goal_title: string
  goal_status: string
  stage_id: string
  stage_title: string
  stage_status: string
  title: string
  description: string
  assignee_id: string
  assignee_name: string
  start_date: string
  due_date: string
  is_recurring: boolean
  rec_freq: string
  rec_weekdays: string
  rec_day: number
  rec_end_date: string
  is_important: boolean
  is_urgent: boolean
  status: string
  sort_order: number
  completed_at: Timestamp | null
  completed_by: string
  completed_by_name: string
  created_at: Timestamp
}

export interface OccurrenceRow {
  id: string
  task_id: string
  occur_date: string
  completed_at: Timestamp
  completed_by: string
  completed_by_name: string
}

export const goalCols = `id, title, description, quadrant, due_date, status, creator_id, created_at, updated_at, completed_at`

export const stageCols = `id, goal_id, title, description, quadrant, start_date, due_date, status, sort_order, created_at, updated_at, completed_at`

export const taskCols = `id, COALESCE(goal_id, '') AS goal_id, COALESCE(stage_id, '') AS stage_id, title, description, assignee_id, start_date, due_date, is_recurring, rec_freq, rec_weekdays, rec_day, rec_end_date, is_important, is_urgent, status, sort_order, COALESCE(completed_by, '') AS completed_by, completed_at, created_at, updated_at`

export const taskViewSelect = `SELECT t.id, COALESCE(t.goal_id, '') AS goal_id, COALESCE(g.title, '') AS goal_title, COALESCE(g.status, '') AS goal_status,
	COALESCE(t.stage_id, '') AS stage_id, COALESCE(s.title, '') AS stage_title, COALESCE(s.status, '') AS stage_status,
	t.title, t.description, t.assignee_id, u.nickname AS assignee_name, t.start_date, t.due_date, t.is_recurring,
	t.rec_freq, t.rec_weekdays, t.rec_day, t.rec_end_date, t.is_important, t.is_urgent, t.status, t.sort_order, t.completed_at,
	COALESCE(t.completed_by, '') AS completed_by, COALESCE(cu.nickname, '') AS completed_by_name, t.created_at
	FROM tasks t
	LEFT JOIN goals g ON g.id = t.goal_id
	LEFT JOIN stages s ON s.id = t.stage_id
	JOIN users u ON u.id = t.assignee_id
	LEFT JOIN users cu ON cu.id = t.completed_by`

// ---- users ----

export function userByEmail(app: App, email: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    app,
    `SELECT id, nickname, email, password_hash, created_at FROM users WHERE email = $1`,
    [email],
  )
}

export function userByID(app: App, id: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    app,
    `SELECT id, nickname, email, password_hash, created_at FROM users WHERE id = $1`,
    [id],
  )
}

export async function insertUser(
  app: App,
  id: string,
  nickname: string,
  email: string,
  passwordHash: string,
): Promise<void> {
  await queryRows(
    app,
    `INSERT INTO users (id, nickname, email, password_hash) VALUES ($1, $2, $3, $4)`,
    [id, nickname, email, passwordHash],
  )
}

export async function updateNickname(app: App, id: string, nickname: string): Promise<void> {
  await queryRows(app, `UPDATE users SET nickname = $1 WHERE id = $2`, [nickname, id])
}

// ---- goals ----

export function getGoalRow(app: App, id: string): Promise<GoalRow | null> {
  return queryOne<GoalRow>(app, `SELECT ${goalCols} FROM goals WHERE id = $1`, [id])
}

export function listGoalRowsForUser(app: App, uid: string): Promise<GoalRow[]> {
  return queryRows<GoalRow>(
    app,
    `SELECT g.id, g.title, g.description, g.quadrant, g.due_date, g.status, g.creator_id, g.created_at, g.updated_at, g.completed_at
		 FROM goals g JOIN goal_members gm ON gm.goal_id = g.id
		 WHERE gm.user_id = $1 ORDER BY g.created_at ASC`,
    [uid],
  )
}

export async function goalMemberRole(app: App, goalID: string, uid: string): Promise<string | null> {
  const row = await queryOne<{ role: string }>(
    app,
    `SELECT role FROM goal_members WHERE goal_id = $1 AND user_id = $2`,
    [goalID, uid],
  )
  return row ? row.role : null
}

export function listGoalMemberRows(app: App, goalID: string): Promise<UserLiteRow[]> {
  return queryRows<UserLiteRow>(
    app,
    `SELECT u.id, u.nickname, u.email, u.created_at
		 FROM goal_members gm JOIN users u ON u.id = gm.user_id
		 WHERE gm.goal_id = $1
		 ORDER BY CASE gm.role WHEN 'creator' THEN 0 ELSE 1 END, gm.joined_at ASC`,
    [goalID],
  )
}

// ---- stages ----

// syncGoalStatus 把「阶段内事项全部完成 → 阶段完成；全部阶段 + 直接事项完成 → 目标完成」写回库。
// 读接口按事项实时推导状态，这里落库是为了让 goals/stages.status 与派生结果保持一致。
export async function syncGoalStatus(app: App, goalID: string): Promise<void> {
  if (goalID === '') return
  await queryRows(
    app,
    `WITH stage_stat AS (
       SELECT s.id,
              COUNT(t.id)::int AS total,
              COUNT(t.id) FILTER (
                WHERE t.status = 'done' OR (t.is_recurring AND t.status = 'ended')
              )::int AS done
         FROM stages s
         LEFT JOIN tasks t ON t.stage_id = s.id
        WHERE s.goal_id = $1
        GROUP BY s.id
     ), stage_upd AS (
       UPDATE stages s SET
         status = CASE WHEN ss.total > 0 AND ss.done = ss.total THEN 'completed' ELSE 'active' END,
         completed_at = CASE
           WHEN ss.total > 0 AND ss.done = ss.total THEN COALESCE(s.completed_at, NOW())
           ELSE NULL
         END,
         updated_at = NOW()
         FROM stage_stat ss
        WHERE s.id = ss.id
     ), direct_stat AS (
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (
                WHERE status = 'done' OR (is_recurring AND status = 'ended')
              )::int AS done
         FROM tasks
        WHERE goal_id = $1 AND stage_id IS NULL
     ), goal_stat AS (
       SELECT (SELECT COUNT(*)::int FROM stage_stat) + d.total AS total,
              (SELECT COUNT(*)::int FROM stage_stat WHERE total > 0 AND done = total) + d.done AS done
         FROM direct_stat d
     )
     UPDATE goals g SET
       status = CASE WHEN gs.total > 0 AND gs.done = gs.total THEN 'completed' ELSE 'active' END,
       completed_at = CASE
         WHEN gs.total > 0 AND gs.done = gs.total THEN COALESCE(g.completed_at, NOW())
         ELSE NULL
       END,
       updated_at = NOW()
       FROM goal_stat gs
      WHERE g.id = $1`,
    [goalID],
  )
}

export function getStageRow(app: App, id: string): Promise<StageRow | null> {
  return queryOne<StageRow>(app, `SELECT ${stageCols} FROM stages WHERE id = $1`, [id])
}

export function listStageRowsForGoal(app: App, goalID: string): Promise<StageRow[]> {
  return queryRows<StageRow>(
    app,
    `SELECT ${stageCols} FROM stages WHERE goal_id = $1 ORDER BY created_at ASC`,
    [goalID],
  )
}

export function latestStageDue(
  app: App,
  goalID: string,
): Promise<{ title: string; due_date: string } | null> {
  return queryOne<{ title: string; due_date: string }>(
    app,
    `SELECT title, due_date FROM stages WHERE goal_id = $1 AND due_date <> '' ORDER BY due_date DESC LIMIT 1`,
    [goalID],
  )
}

export function latestStageStart(
  app: App,
  goalID: string,
): Promise<{ title: string; start_date: string } | null> {
  return queryOne<{ title: string; start_date: string }>(
    app,
    `SELECT title, start_date FROM stages WHERE goal_id = $1 AND start_date <> '' ORDER BY start_date DESC LIMIT 1`,
    [goalID],
  )
}

// ---- tasks ----

export function getTaskRaw(app: App, id: string): Promise<TaskRow | null> {
  return queryOne<TaskRow>(app, `SELECT ${taskCols} FROM tasks WHERE id = $1`, [id])
}

export function getTaskView(app: App, id: string): Promise<TaskViewRow | null> {
  return queryOne<TaskViewRow>(app, `${taskViewSelect} WHERE t.id = $1`, [id])
}

export function listTaskViewsForGoal(app: App, goalID: string): Promise<TaskViewRow[]> {
  return queryRows<TaskViewRow>(
    app,
    `${taskViewSelect} WHERE t.goal_id = $1 ORDER BY t.created_at ASC`,
    [goalID],
  )
}

export function listTaskViewsForUser(app: App, uid: string): Promise<TaskViewRow[]> {
  return queryRows<TaskViewRow>(
    app,
    `${taskViewSelect}
		WHERE EXISTS (SELECT 1 FROM goal_members gm WHERE gm.goal_id = t.goal_id AND gm.user_id = $1)
		   OR (t.goal_id IS NULL AND t.assignee_id = $1)
		ORDER BY t.created_at ASC`,
    [uid],
  )
}

export function listPendingTaskViewsAssignedTo(app: App, uid: string): Promise<TaskViewRow[]> {
  return queryRows<TaskViewRow>(
    app,
    `${taskViewSelect}
		WHERE t.assignee_id = $1 AND t.status IN ('pending', 'doing') AND t.goal_id IS NOT NULL
		ORDER BY t.due_date ASC, t.created_at ASC`,
    [uid],
  )
}

// ---- sort order ----

// 目标下阶段的下一个排序值：追加到末尾。
export async function nextStageSortOrder(app: App, goalID: string): Promise<number> {
  const row = await queryOne<{ max_order: number | null }>(
    app,
    `SELECT MAX(sort_order)::int AS max_order FROM stages WHERE goal_id = $1`,
    [goalID],
  )
  return (row?.max_order ?? 0) + 1
}

// 事项的下一个排序值，按所属范围（阶段内 / 目标直挂 / 独立）取最大值 +1。
export async function nextTaskSortOrder(
  app: App,
  goalID: string,
  stageID: string,
  uid: string,
): Promise<number> {
  const row = await queryOne<{ max_order: number | null }>(
    app,
    `SELECT MAX(sort_order)::int AS max_order FROM tasks
		 WHERE COALESCE(goal_id, '') = $1 AND COALESCE(stage_id, '') = $2
		   AND ($3 = '' OR assignee_id = $3)`,
    [goalID, stageID, goalID === '' ? uid : ''],
  )
  return (row?.max_order ?? 0) + 1
}

// 某一排序范围内（同目标同阶段，或独立事项按负责人）的全部事项 ID。
export async function listTaskIDsInScope(
  app: App,
  goalID: string,
  stageID: string,
  uid: string,
): Promise<string[]> {
  const rows = await queryRows<{ id: string }>(
    app,
    `SELECT id FROM tasks
		 WHERE COALESCE(goal_id, '') = $1 AND COALESCE(stage_id, '') = $2
		   AND ($3 = '' OR assignee_id = $3)`,
    [goalID, stageID, goalID === '' ? uid : ''],
  )
  return rows.map((r) => r.id)
}

// ---- occurrences ----

export function listOccurrencesForUserByDate(
  app: App,
  uid: string,
  start: string,
  end: string,
): Promise<OccurrenceRow[]> {
  return queryRows<OccurrenceRow>(
    app,
    `SELECT o.id, o.task_id, o.occur_date, o.completed_at, o.completed_by, COALESCE(cu.nickname, '') AS completed_by_name
		 FROM task_occurrences o
		 JOIN tasks t ON t.id = o.task_id
		 LEFT JOIN users cu ON cu.id = o.completed_by
		 WHERE o.occur_date >= $2 AND o.occur_date <= $3
		   AND (EXISTS (SELECT 1 FROM goal_members gm WHERE gm.goal_id = t.goal_id AND gm.user_id = $1)
		        OR (t.goal_id IS NULL AND t.assignee_id = $1))
		 ORDER BY o.occur_date ASC`,
    [uid, start, end],
  )
}

export function listOccurrencesForUserByCompletedRange(
  app: App,
  uid: string,
  from: Date,
  to: Date,
): Promise<OccurrenceRow[]> {
  return queryRows<OccurrenceRow>(
    app,
    `SELECT o.id, o.task_id, o.occur_date, o.completed_at, o.completed_by, COALESCE(cu.nickname, '') AS completed_by_name
		 FROM task_occurrences o
		 JOIN tasks t ON t.id = o.task_id
		 LEFT JOIN users cu ON cu.id = o.completed_by
		 WHERE o.completed_at >= $2 AND o.completed_at < $3
		   AND (EXISTS (SELECT 1 FROM goal_members gm WHERE gm.goal_id = t.goal_id AND gm.user_id = $1)
		        OR (t.goal_id IS NULL AND t.assignee_id = $1))
		 ORDER BY o.completed_at DESC`,
    [uid, from, to],
  )
}
