// 所有业务日期均按固定东八区(CST, +08:00)计算,与 Go 版 time.FixedZone("CST", 8*3600) 保持一致。

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDate(d: Date): string {
  const t = new Date(d.getTime() + TZ_OFFSET_MS)
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

export function formatTime(d: Date): string {
  const t = new Date(d.getTime() + TZ_OFFSET_MS)
  return `${formatDate(d)}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}+08:00`
}

export function todayStr(): string {
  return formatDate(new Date())
}

export function nowHours(): number {
  return Date.now()
}

// 解析 YYYY-MM-DD 为「UTC 零点的日历日期」对象,便于做无时区的日历运算。
export function parseDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const dt = new Date(0)
  dt.setUTCFullYear(y, mo - 1, d)
  dt.setUTCHours(0, 0, 0, 0)
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null
  }
  return dt
}

export function calDateToString(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function addDays(date: string, days: number): string {
  const d = parseDate(date)
  if (!d) return date
  d.setUTCDate(d.getUTCDate() + days)
  return calDateToString(d)
}

// 返回某日所在周的周一（东八区日历周，周一为一周开始）。
export function weekStart(dateStr: string): string {
  const d = parseDate(dateStr)
  if (!d) return dateStr
  const offset = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - offset)
  return calDateToString(d)
}

// 把数据库返回的 timestamptz 值统一转为 Date。
export function toDate(v: unknown): Date | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}
