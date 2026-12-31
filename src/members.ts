import type { App } from './db'
import { queryRows } from './db'
import { requireGoalAccess, toTypesUser } from './core'
import { BadRequest, Conflict, Forbidden, NotFound } from './errors'
import { goalMemberRole, userByEmail } from './rows'
import type { OkResp, UserResp } from './types'
import { validateEmail } from './validate'

export async function AddMember(app: App, uid: string, goalID: string, rawEmail: string): Promise<UserResp> {
  const { role } = await requireGoalAccess(app, uid, goalID)
  if (role !== 'creator') {
    throw Forbidden('仅目标创建者可管理成员')
  }
  const email = validateEmail(rawEmail)
  const target = await userByEmail(app, email)
  if (!target) {
    throw BadRequest('该邮箱尚未注册，请对方先注册后添加')
  }
  const existing = await goalMemberRole(app, goalID, target.id)
  if (existing !== null) {
    throw Conflict('该成员已在目标中')
  }
  await queryRows(app, `INSERT INTO goal_members (goal_id, user_id, role) VALUES ($1, $2, 'member')`, [
    goalID,
    target.id,
  ])
  return { user: toTypesUser(target) }
}

export async function RemoveMember(
  app: App,
  uid: string,
  goalID: string,
  userId: string,
  transferTo: string,
): Promise<OkResp> {
  const { role } = await requireGoalAccess(app, uid, goalID)
  if (role !== 'creator') {
    throw Forbidden('仅目标创建者可管理成员')
  }
  if (userId === uid) {
    throw BadRequest('不能移除目标创建者')
  }
  const targetRole = await goalMemberRole(app, goalID, userId)
  if (targetRole === null) {
    throw NotFound('该成员不在目标中')
  }
  const countRow = await queryRows<{ count: number }>(
    app,
    `SELECT COUNT(*)::int AS count FROM tasks WHERE goal_id = $1 AND assignee_id = $2 AND status IN ('pending', 'doing')`,
    [goalID, userId],
  )
  const pendingCount = countRow.length > 0 ? Number(countRow[0].count) : 0

  let msg = '已移除成员'
  if (pendingCount > 0) {
    const target = transferTo
    if (target === '') {
      throw BadRequest('该成员有待完成事项，请选择接收人')
    }
    if (target === userId) {
      throw BadRequest('请选择接收人')
    }
    const transferRole = await goalMemberRole(app, goalID, target)
    if (transferRole === null) {
      throw BadRequest('请选择接收人')
    }
    // 转移待完成事项 + 移除成员在一个事务中完成(与 Go 版 TransactCtx 行为一致)。
    const sql = app.sql
    await sql.transaction([
      sql.query(
        `UPDATE tasks SET assignee_id = $1, updated_at = NOW() WHERE goal_id = $2 AND assignee_id = $3 AND status IN ('pending', 'doing')`,
        [target, goalID, userId],
      ),
      sql.query(`DELETE FROM goal_members WHERE goal_id = $1 AND user_id = $2`, [goalID, userId]),
    ])
    msg = `已移除成员并转移 ${pendingCount} 条事项`
  } else {
    await queryRows(app, `DELETE FROM goal_members WHERE goal_id = $1 AND user_id = $2`, [
      goalID,
      userId,
    ])
  }
  return { message: msg }
}
