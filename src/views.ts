import { buildGoals, recurrenceOf, taskViewToItem, TaskDoing, TaskDone, TaskPending } from './core'
import type { App } from './db'
import { BadRequest } from './errors'
import {
  listOccurrencesForUserByCompletedRange,
  listOccurrencesForUserByDate,
  listPendingTaskViewsAssignedTo,
  listTaskViewsForUser,
  type OccurrenceRow,
  type TaskViewRow,
} from './rows'
import {
  calDateToString,
  formatDate,
  formatTime,
  parseDate,
  toDate,
  todayStr,
} from './time'
import { futureOccurrences } from './tasks'
import type { CalendarResp, TaskItem, TeamResp, TodayResp } from './types'
import { datePart, validateDateField } from './validate'

export function occurrenceItem(
  row: TaskViewRow,
  occurDate: string,
  completed: boolean,
  overdue: boolean,
  completedAt: Date | null,
  completedBy: string,
  completedByName: string,
): TaskItem {
  const item = taskViewToItem(row)
  item.occurDate = occurDate
  item.key = `${row.id}:${occurDate}`
  item.completed = completed
  item.overdue = overdue
  item.completedAt = completedAt ? formatTime(completedAt) : ''
  item.completedBy = completedBy
  item.completedByName = completedByName
  return item
}

// CST 当日 00:00 对应的时间点:日历日期(UTC 零点表示)减 8 小时。
export function cstDayStart(dateStr: string): Date {
  const d = parseDate(dateStr)
  if (!d) return new Date(0)
  return new Date(d.getTime() - 8 * 60 * 60 * 1000)
}

export async function Today(app: App, uid: string, scopeRaw: string): Promise<TodayResp> {
  let scope = scopeRaw
  if (scope !== 'all') {
    scope = 'mine'
  }
  const today = todayStr()
  const rows = await listTaskViewsForUser(app, uid)
  const overdue: TaskItem[] = []
  const todayItems: TaskItem[] = []
  const unplanned: TaskItem[] = []
  const completed: TaskItem[] = []
  const byID = new Map<string, TaskViewRow>()
  for (const tr of rows) {
    byID.set(tr.id, tr)
    if (scope === 'mine' && tr.assignee_id !== uid) {
      continue
    }
    const dueDay = datePart(tr.due_date)
    if (tr.is_recurring) {
      if (tr.status !== TaskPending && tr.status !== TaskDoing) {
        continue
      }
      if (dueDay < today) {
        overdue.push(occurrenceItem(tr, dueDay, false, true, null, '', ''))
      } else if (dueDay === today) {
        todayItems.push(occurrenceItem(tr, dueDay, false, false, null, '', ''))
      }
      continue
    }
    if (tr.status === TaskPending || tr.status === TaskDoing) {
      // 开始时间已到（含早已开始未完成）就归入「今天要做」；没设开始且截止未到的先进「未计划」池。
      const startDay = datePart(tr.start_date)
      if (dueDay < today) {
        overdue.push(occurrenceItem(tr, dueDay, false, true, null, '', ''))
      } else if ((startDay !== '' && startDay <= today) || dueDay === today) {
        todayItems.push(occurrenceItem(tr, dueDay, false, false, null, '', ''))
      } else if (startDay === '') {
        unplanned.push(occurrenceItem(tr, dueDay, false, false, null, '', ''))
      }
    } else if (tr.status === TaskDone) {
      const completedAt = toDate(tr.completed_at)
      if (completedAt && formatDate(completedAt) === today) {
        completed.push(
          occurrenceItem(tr, dueDay, true, false, completedAt, tr.completed_by, tr.completed_by_name),
        )
      }
    }
  }
  const from = cstDayStart(today)
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000)
  const occs = await listOccurrencesForUserByCompletedRange(app, uid, from, to)
  for (const occ of occs) {
    const tr = byID.get(occ.task_id)
    if (!tr) continue
    if (scope === 'mine' && tr.assignee_id !== uid) continue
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
  overdue.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0
  })
  todayItems.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
  unplanned.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0
  })
  completed.sort((a, b) => (a.completedAt === b.completedAt ? 0 : a.completedAt > b.completedAt ? -1 : 1))
  return { date: today, overdue, today: todayItems, unplanned, completed }
}

export async function Calendar(
  app: App,
  uid: string,
  startRaw: string,
  endRaw: string,
): Promise<CalendarResp> {
  let start = startRaw.trim()
  let end = endRaw.trim()
  if (start === '' && end === '') {
    const local = new Date(Date.now() + 8 * 60 * 60 * 1000)
    const y = local.getUTCFullYear()
    const m = local.getUTCMonth()
    const first = new Date(0)
    first.setUTCFullYear(y, m, 1)
    first.setUTCHours(0, 0, 0, 0)
    const last = new Date(0)
    last.setUTCFullYear(y, m + 1, 0)
    last.setUTCHours(0, 0, 0, 0)
    start = calDateToString(first)
    end = calDateToString(last)
  }
  try {
    validateDateField(start)
  } catch {
    throw BadRequest('开始日期格式应为 YYYY-MM-DD')
  }
  try {
    validateDateField(end)
  } catch {
    throw BadRequest('结束日期格式应为 YYYY-MM-DD')
  }
  if (end < start) {
    throw BadRequest('开始日期不能晚于结束日期')
  }
  const sd = parseDate(start)
  const ed = parseDate(end)
  if (sd && ed && ed.getTime() - sd.getTime() > 70 * 24 * 60 * 60 * 1000) {
    throw BadRequest('日历范围不能超过 62 天')
  }
  const today = todayStr()
  const rows = await listTaskViewsForUser(app, uid)
  const occRows = await listOccurrencesForUserByDate(app, uid, start, end)
  const occByTask = new Map<string, OccurrenceRow[]>()
  for (const o of occRows) {
    const list = occByTask.get(o.task_id) ?? []
    list.push(o)
    occByTask.set(o.task_id, list)
  }
  const items: TaskItem[] = []
  for (const tr of rows) {
    if (tr.is_recurring) {
      const rec = recurrenceOf(tr.rec_freq, tr.rec_weekdays, tr.rec_day, tr.rec_end_date)
      for (const o of occByTask.get(tr.id) ?? []) {
        items.push(
          occurrenceItem(
            tr,
            o.occur_date,
            true,
            false,
            toDate(o.completed_at),
            o.completed_by,
            o.completed_by_name,
          ),
        )
      }
      if (tr.status !== TaskPending && tr.status !== TaskDoing) {
        continue
      }
      const dueDay = datePart(tr.due_date)
      if (dueDay >= start && dueDay <= end) {
        const overdue = dueDay < today
        items.push(occurrenceItem(tr, dueDay, false, overdue, null, '', ''))
      }
      let after = dueDay
      if (after < today) {
        after = today
      }
      for (const ds of futureOccurrences(after, end, rec)) {
        if (ds < start) {
          continue
        }
        if (tr.rec_end_date !== '' && ds > tr.rec_end_date) {
          continue
        }
        items.push(occurrenceItem(tr, ds, false, false, null, '', ''))
      }
      continue
    }
    const dueDay = datePart(tr.due_date)
    if (dueDay >= start && dueDay <= end) {
      const completed = tr.status === TaskDone
      const overdue = (tr.status === TaskPending || tr.status === TaskDoing) && dueDay < today
      let completedAt: Date | null = null
      if (completed) {
        completedAt = toDate(tr.completed_at)
      }
      items.push(
        occurrenceItem(tr, dueDay, completed, overdue, completedAt, tr.completed_by, tr.completed_by_name),
      )
    }
  }
  items.sort((a, b) => {
    if (a.occurDate !== b.occurDate) return a.occurDate < b.occurDate ? -1 : 1
    if (a.goalTitle !== b.goalTitle) return a.goalTitle < b.goalTitle ? -1 : 1
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0
  })
  return { items }
}

export async function Team(app: App, uid: string): Promise<TeamResp> {
  const assignedRows = await listPendingTaskViewsAssignedTo(app, uid)
  const assigned: TaskItem[] = assignedRows.map(taskViewToItem)
  const goals = await buildGoals(app, uid, '')
  const shared = goals.filter((g) => g.shared)
  return { assigned, sharedGoals: shared }
}
