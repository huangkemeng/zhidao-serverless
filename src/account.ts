import { hashPassword, signToken, verifyPassword } from './auth'
import type { App } from './db'
import { toTypesUser } from './core'
import { BadRequest, Conflict, isDuplicateError, NotFound } from './errors'
import { insertUser, updateNickname, userByEmail, userByID } from './rows'
import type { AuthResp, UserResp } from './types'
import {
  normalizeEmail,
  validateEmail,
  validateNickname,
  validatePassword,
} from './validate'

export async function Register(
  app: App,
  req: { nickname: string; email: string; password: string },
): Promise<AuthResp> {
  const nickname = validateNickname(req.nickname)
  const email = validateEmail(req.email)
  validatePassword(req.password)

  const existing = await userByEmail(app, email)
  if (existing) {
    throw Conflict('该邮箱已注册，可直接登录')
  }

  const hash = await hashPassword(req.password)
  const id = crypto.randomUUID()
  try {
    await insertUser(app, id, nickname, email, hash)
  } catch (err) {
    if (isDuplicateError(err)) {
      throw Conflict('该邮箱已注册，可直接登录')
    }
    throw err
  }
  const u = await userByID(app, id)
  if (!u) {
    throw new Error('用户创建失败')
  }
  const token = await signToken(app.cfg, id)
  return { token, user: toTypesUser(u) }
}

export async function Login(
  app: App,
  req: { email: string; password: string },
): Promise<AuthResp> {
  const email = normalizeEmail(req.email)
  if (email === '' || req.password === '') {
    throw BadRequest('邮箱或密码错误')
  }
  const u = await userByEmail(app, email)
  if (!u) {
    throw BadRequest('邮箱或密码错误')
  }
  if (!verifyPassword(req.password, u.password_hash)) {
    throw BadRequest('邮箱或密码错误')
  }
  const token = await signToken(app.cfg, u.id)
  return { token, user: toTypesUser(u) }
}

export async function Me(app: App, uid: string): Promise<UserResp> {
  const u = await userByID(app, uid)
  if (!u) {
    throw NotFound('用户不存在')
  }
  return { user: toTypesUser(u) }
}

export async function UpdateMe(app: App, uid: string, nicknameRaw: string): Promise<UserResp> {
  const nickname = validateNickname(nicknameRaw)
  await updateNickname(app, uid, nickname)
  return Me(app, uid)
}
