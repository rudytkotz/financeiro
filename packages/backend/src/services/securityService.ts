/**
 * Segurança da conta: versão do token (sair de todos os aparelhos), histórico
 * de acessos, troca de senha no app e código de confirmação pelo Telegram.
 */
import { randomInt, randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { db } from '../db/index.js'
import { loginEvents, telegramLinks, users } from '../db/schema.js'
import { makeError } from '../lib/errors.js'

export const MIN_PASSWORD = 8

// ---------------------------------------------------------------------------
// Versão do token: cache curto para não consultar o banco a cada requisição
// ---------------------------------------------------------------------------
const versionCache = new Map<string, { v: number; at: number }>()
const CACHE_MS = 30_000

export async function currentTokenVersion(userId: string): Promise<number | null> {
  const hit = versionCache.get(userId)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.v
  const [u] = await db.select({ v: users.tokenVersion }).from(users).where(eq(users.id, userId)).limit(1)
  if (!u) return null
  versionCache.set(userId, { v: u.v, at: Date.now() })
  return u.v
}

async function bumpTokenVersion(userId: string): Promise<number> {
  const [u] = await db.select({ v: users.tokenVersion }).from(users).where(eq(users.id, userId)).limit(1)
  const v = (u?.v ?? 0) + 1
  await db.update(users).set({ tokenVersion: v }).where(eq(users.id, userId))
  versionCache.set(userId, { v, at: Date.now() })
  return v
}

// ---------------------------------------------------------------------------
// Histórico de acessos
// ---------------------------------------------------------------------------
export async function recordLogin(userId: string, success: boolean, ip: string | undefined, userAgent: string | undefined, method = 'senha'): Promise<void> {
  try {
    await db.insert(loginEvents).values({
      userId,
      success,
      ip: ip?.slice(0, 64) ?? null,
      userAgent: userAgent?.slice(0, 255) ?? null,
      method,
    })
  } catch (err) {
    console.error('Falha ao registrar acesso', err)
  }
}

export async function getSecurityInfo(userId: string) {
  const [u] = await db.select({ twoFactor: users.twoFactor }).from(users).where(eq(users.id, userId)).limit(1)
  const [link] = await db.select({ id: telegramLinks.id }).from(telegramLinks).where(eq(telegramLinks.userId, userId)).limit(1)
  const logins = await db
    .select({ success: loginEvents.success, ip: loginEvents.ip, userAgent: loginEvents.userAgent, method: loginEvents.method, createdAt: loginEvents.createdAt })
    .from(loginEvents)
    .where(eq(loginEvents.userId, userId))
    .orderBy(desc(loginEvents.createdAt))
    .limit(20)
  return { twoFactor: u?.twoFactor ?? false, telegramLinked: !!link, logins }
}

export async function changePassword(userId: string, current: string, next: string): Promise<number> {
  if (next.length < MIN_PASSWORD) throw makeError(422, 'WEAK_PASSWORD', `A nova senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`)
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!u || !(await bcrypt.compare(current, u.passwordHash))) throw makeError(401, 'INVALID_PASSWORD', 'A senha atual está errada.')
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 10) }).where(eq(users.id, userId))
  return bumpTokenVersion(userId)
}

export async function logoutEverywhere(userId: string): Promise<number> {
  return bumpTokenVersion(userId)
}

export async function setTwoFactor(userId: string, enabled: boolean): Promise<void> {
  if (enabled) {
    const [link] = await db.select({ id: telegramLinks.id }).from(telegramLinks).where(eq(telegramLinks.userId, userId)).limit(1)
    if (!link) throw makeError(422, 'TELEGRAM_REQUIRED', 'Vincule o Telegram primeiro (/vincular no bot) para receber o código.')
  }
  await db.update(users).set({ twoFactor: enabled }).where(eq(users.id, userId))
}

// ---------------------------------------------------------------------------
// Código de confirmação no login (enviado pelo Telegram)
// ---------------------------------------------------------------------------
interface Challenge { userId: string; code: string; expires: number; attempts: number }
const challenges = new Map<string, Challenge>()
const CHALLENGE_MS = 5 * 60 * 1000

export function createChallenge(userId: string): { challengeId: string; code: string } {
  const now = Date.now()
  for (const [k, c] of challenges) if (c.expires < now) challenges.delete(k)
  const challengeId = randomUUID()
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  challenges.set(challengeId, { userId, code, expires: now + CHALLENGE_MS, attempts: 0 })
  return { challengeId, code }
}

/** Confere o código. Devolve o id do usuário ou lança erro. */
export function verifyChallenge(challengeId: string, code: string): string {
  const c = challenges.get(challengeId)
  if (!c || c.expires < Date.now()) {
    challenges.delete(challengeId)
    throw makeError(401, 'CODE_EXPIRED', 'O código expirou. Entre de novo para receber outro.')
  }
  c.attempts++
  if (c.code !== code.trim()) {
    if (c.attempts >= 5) challenges.delete(challengeId)
    throw makeError(401, 'INVALID_CODE', 'Código errado.')
  }
  challenges.delete(challengeId)
  return c.userId
}
