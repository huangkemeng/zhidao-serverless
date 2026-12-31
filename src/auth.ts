import { pbkdf2Sync } from 'node:crypto'
import { pbkdf2 as noblePbkdf2 } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import type { AppConfig } from './config'

const PBKDF2_ITER = 120000
const encoder = new TextEncoder()

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

function fromBase64(s: string): Uint8Array | null {
  try {
    const padded = s + '='.repeat((4 - (s.length % 4)) % 4)
    const bin = atob(padded)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

function base64RawStd(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/=+$/, '')
}

function base64RawStdDecode(s: string): Uint8Array | null {
  if (s.includes('=')) return null
  return fromBase64(s)
}

function base64RawUrl(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64RawUrlDecode(s: string): Uint8Array | null {
  if (s.includes('=')) return null
  return fromBase64(s.replace(/-/g, '+').replace(/_/g, '/'))
}

// Workers 部署环境对 crypto.subtle 的 PBKDF2 有 100000 次迭代上限,而存量密码哈希是 120000 次,
// 因此优先走 node:crypto 的原生实现;若被限制则回退到纯 JS 实现,保证与 Go 版哈希格式互通。
function pbkdf2(password: string, salt: Uint8Array, iterations: number, keyLen: number): Uint8Array {
  try {
    return new Uint8Array(pbkdf2Sync(password, salt, iterations, keyLen, 'sha256'))
  } catch {
    return noblePbkdf2(sha256, password, salt, { c: iterations, dkLen: keyLen })
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = pbkdf2(password, salt, PBKDF2_ITER, 32)
  return `pbkdf2$${PBKDF2_ITER}$${base64RawStd(salt)}$${base64RawStd(key)}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') {
    return false
  }
  if (!/^\d+$/.test(parts[1])) {
    return false
  }
  const iter = Number(parts[1])
  if (!Number.isSafeInteger(iter) || iter <= 0) {
    return false
  }
  const salt = base64RawStdDecode(parts[2])
  if (!salt) {
    return false
  }
  const want = base64RawStdDecode(parts[3])
  if (!want || want.length === 0) {
    return false
  }
  let got: Uint8Array
  try {
    got = pbkdf2(password, salt, iter, want.length)
  } catch {
    return false
  }
  return constantTimeEqual(got, want)
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

async function hmacSha256(secret: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    secret as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, data as unknown as BufferSource)
  return new Uint8Array(sig)
}

interface TokenPayload {
  sub: string
  exp: number
}

export async function signToken(cfg: AppConfig, uid: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + cfg.expireHours * 3600
  const raw = encoder.encode(JSON.stringify({ sub: uid, exp } as TokenPayload))
  const payload = base64RawUrl(raw)
  const sig = await hmacSha256(encoder.encode(cfg.authSecret), encoder.encode(payload))
  return `${payload}.${base64RawUrl(sig)}`
}

export async function parseToken(cfg: AppConfig, token: string): Promise<string | null> {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const got = base64RawUrlDecode(parts[1])
  if (!got) return null
  const want = await hmacSha256(encoder.encode(cfg.authSecret), encoder.encode(parts[0]))
  if (!constantTimeEqual(want, got)) return null
  const raw = base64RawUrlDecode(parts[0])
  if (!raw) return null
  let p: TokenPayload
  try {
    p = JSON.parse(new TextDecoder().decode(raw)) as TokenPayload
  } catch {
    return null
  }
  if (!p || typeof p.sub !== 'string' || p.sub === '') return null
  if (typeof p.exp !== 'number' || Math.floor(Date.now() / 1000) > p.exp) return null
  return p.sub
}
