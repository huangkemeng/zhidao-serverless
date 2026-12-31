// Token 有效期:30 天
export const TOKEN_EXPIRE_DAYS = 30
export const TOKEN_EXPIRE_HOURS = TOKEN_EXPIRE_DAYS * 24 // 720

export interface Env {
  DATABASE_URL?: string
  AUTH_SECRET?: string
  AUTH_EXPIRE_HOURS?: string
}

export interface AppConfig {
  databaseUrl: string
  authSecret: string
  expireHours: number
}

export function loadConfig(env: Env): AppConfig {
  const databaseUrl = (env.DATABASE_URL ?? '').trim()
  const authSecret = (env.AUTH_SECRET ?? '').trim() || 'zhidao-dev-secret'
  let expireHours = Number((env.AUTH_EXPIRE_HOURS ?? '').trim() || '0')
  if (!Number.isFinite(expireHours) || expireHours <= 0) {
    expireHours = TOKEN_EXPIRE_HOURS
  }
  return { databaseUrl, authSecret, expireHours }
}
