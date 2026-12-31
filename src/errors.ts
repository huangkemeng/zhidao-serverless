export class AppError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function BadRequest(msg: string): AppError {
  return new AppError(400, 'bad_request', msg)
}

export function Unauthorized(msg: string): AppError {
  return new AppError(401, 'unauthorized', msg)
}

export function Forbidden(msg: string): AppError {
  return new AppError(403, 'forbidden', msg)
}

export function NotFound(msg: string): AppError {
  return new AppError(404, 'not_found', msg)
}

export function Conflict(msg: string): AppError {
  return new AppError(409, 'conflict', msg)
}

export function isDuplicateError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null
  if (!e) return false
  if (e.code === '23505') return true
  return typeof e.message === 'string' && e.message.toLowerCase().includes('duplicate')
}
