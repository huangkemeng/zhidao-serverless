import { BadRequest } from './errors'
import { parseDate } from './time'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
const encoder = new TextEncoder()

export function runeLen(s: string): number {
  return [...s].length
}

export function byteLen(s: string): number {
  return encoder.encode(s).length
}

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase()
}

export function validateNickname(raw: string): string {
  const s = raw.trim()
  const n = runeLen(s)
  if (n < 2 || n > 20) {
    throw BadRequest('请输入 2-20 字的昵称')
  }
  return s
}

export function validateEmail(raw: string): string {
  const s = normalizeEmail(raw)
  if (s === '' || byteLen(s) > 100 || !emailPattern.test(s)) {
    throw BadRequest('请输入正确的邮箱地址')
  }
  return s
}

export function validatePassword(pw: string): void {
  const n = byteLen(pw)
  const msg = '密码需为 8-32 位，且同时包含字母和数字'
  if (n < 8 || n > 32) {
    throw BadRequest(msg)
  }
  let hasLetter = false
  let hasDigit = false
  for (const r of pw) {
    if ((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')) hasLetter = true
    if (r >= '0' && r <= '9') hasDigit = true
  }
  if (!hasLetter || !hasDigit) {
    throw BadRequest(msg)
  }
}

export function validateQuadrant(q: string): void {
  if (!['q1', 'q2', 'q3', 'q4'].includes(q)) {
    throw BadRequest('请选择四象限')
  }
}

export function validateDateField(s: string): void {
  if (!datePattern.test(s) || !parseDate(s)) {
    throw BadRequest('日期格式应为 YYYY-MM-DD')
  }
}

// datePart 取出 YYYY-MM-DD 或 YYYY-MM-DDTHH:MM 中的日期部分。
export function datePart(s: string): string {
  if (s.length > 10 && (s[10] === 'T' || s[10] === ' ')) {
    return s.slice(0, 10)
  }
  return s
}

// splitDateTime 拆分日期与时间,时间可能为空。
export function splitDateTime(s: string): [string, string] {
  if (s.length > 10 && (s[10] === 'T' || s[10] === ' ')) {
    return [s.slice(0, 10), s.slice(11)]
  }
  return [s, '']
}

// startAfterEnd 判断开始时间是否晚于结束时间:先比日期,同一天且双方都填了时分时再比时分。
export function startAfterEnd(start: string, end: string): boolean {
  const sd = datePart(start)
  const ed = datePart(end)
  if (sd !== ed) {
    return sd > ed
  }
  const [, st] = splitDateTime(start)
  const [, et] = splitDateTime(end)
  if (st !== '' && et !== '') {
    return st > et
  }
  return false
}

// normalizeDateTimeField 接受 YYYY-MM-DD 或 YYYY-MM-DDTHH:MM,返回统一格式。
export function normalizeDateTimeField(raw: string): string {
  const s = raw.trim()
  if (s === '') return ''
  const [date, tm] = splitDateTime(s)
  const badMsg = '时间格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:MM'
  if (!datePattern.test(date) || !parseDate(date) || date.length !== 10) {
    throw BadRequest(badMsg)
  }
  if (tm === '') {
    return date
  }
  if (tm.length !== 5 || !timePattern.test(tm)) {
    throw BadRequest(badMsg)
  }
  return `${date}T${tm}`
}

export function validateTitle(raw: string, min: number, max: number, msg: string): string {
  const s = raw.trim()
  const n = runeLen(s)
  if (n < min || n > max) {
    throw BadRequest(msg)
  }
  return s
}

export function validateDescription(raw: string, max: number, msg: string): void {
  if (runeLen(raw) > max) {
    throw BadRequest(msg)
  }
}
