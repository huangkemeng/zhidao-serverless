import { buildGoals, StatusActive, TaskDone, TaskDoing, TaskPending } from './core'
import type { App } from './db'
import { BadRequest } from './errors'
import { listOccurrencesForUserByCompletedRange, listTaskViewsForUser } from './rows'
import { addDays, todayStr, toDate, weekStart } from './time'
import type { ReviewWeekResp, TaskItem } from './types'
import { datePart, validateDateField } from './validate'
import { cstDayStart, occurrenceItem } from './views'

// ReviewWeek 返回某一周的回顾：本周完成的事项、仍然逾期的事项、进行中的目标。
// start 为任意日期，统一归到所在周的周一；缺省时取本周。
export async function ReviewWeek(app: App, uid: string, startRaw: string): Promise<ReviewWeekResp> {
  const today = todayStr()
  let start = startRaw.trim()
  if (start === '') {
    start = weekStart(today)
  } else {
    try {
      validateDateField(start)
    } catch {
      throw BadRequest('开始日期格式应为 YYYY-MM-DD')
    }
    start = weekStart(start)
  }
  const end = addDays(start, 6)
  const from = cstDayStart(start)
  const to = new Date(cstDayStart(end).getTime() + 24 * 60 * 60 * 1000)

  const rows = await listTaskViewsForUser(app, uid)
  const byID = new Map(rows.map((r) => [r.id, r]))

  const completed: TaskItem[] = []
  for (const tr of rows) {
    if (tr.is_recurring || tr.status !== TaskDone) continue
    const completedAt = toDate(tr.completed_at)
    if (!completedAt || completedAt < from || completedAt >= to) continue
    completed.push(
      occurrenceItem(
        tr,
        datePart(tr.due_date),
        true,
        false,
        completedAt,
        tr.completed_by,
        tr.completed_by_name,
      ),
    )
  }
  // 循环事项按完成记录（occurrence）统计，与今日视图的口径一致。
  const occs = await listOccurrencesForUserByCompletedRange(app, uid, from, to)
  for (const occ of occs) {
    const tr = byID.get(occ.task_id)
    if (!tr) continue
    completed.push(
      occurrenceItem(
        tr,
        occ.occur_date,
        true,
        false,
        toDate(occ.completed_at),
        occ.completed_by,
        occ.completed_by_name,
      ),
    )
  }

  // 仍逾期：截至今天仍未完成且已过结束时间、由我负责的事项。
  const overdue: TaskItem[] = []
  for (const tr of rows) {
    if (tr.assignee_id !== uid) continue
    if (tr.status !== TaskPending && tr.status !== TaskDoing) continue
    const dueDay = datePart(tr.due_date)
    if (dueDay < today) {
      overdue.push(occurrenceItem(tr, dueDay, false, true, null, '', ''))
    }
  }

  const goals = await buildGoals(app, uid, '')
  const reviewGoals = goals
    .filter((g) => g.status === StatusActive)
    .map((g) => ({
      id: g.id,
      title: g.title,
      dueDate: g.dueDate,
      status: g.status,
      progress: g.progress,
    }))

  completed.sort((a, b) => (a.completedAt === b.completedAt ? 0 : a.completedAt > b.completedAt ? -1 : 1))
  overdue.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0
  })
  return { start, end, completed, overdue, goals: reviewGoals }
}
