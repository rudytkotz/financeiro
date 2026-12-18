/**
 * Compartilhar finanças: o dono convida outro usuário (pelo nome de usuário)
 * para ver ou editar as finanças dele. Cada pessoa continua com a própria
 * conta, privada; quem foi convidado pode alternar para a visão do dono.
 */
import type { FastifyRequest } from 'fastify'
import { and, eq, or, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { accountShares, users } from '../db/schema.js'
import { makeError } from '../lib/errors.js'
import type { AuthUser } from '../lib/auth.js'

export type SharePermission = 'ver' | 'editar'

export interface ShareInfo {
  id: string
  permission: SharePermission
  createdAt: string | null
  ownerId: string
  ownerUsername: string
  memberId: string
  memberUsername: string
}

// Rotas que nunca valem "em nome" de outra pessoa
const OWN_ONLY = [/^\/api\/shares/, /^\/api\/admin/, /^\/api\/security/, /^\/api\/backup\/restore/, /^\/api\/alerts\/dispatch/, /^\/api\/pluggy/]

/**
 * Hook de autenticação: com o cabeçalho X-Act-As, troca o usuário da
 * requisição pelo dono das finanças, se houver compartilhamento. Devolve um
 * erro (status + mensagem) quando o acesso não é permitido.
 */
export async function applySharedAccess(request: FastifyRequest, ownerId: string): Promise<{ status: number; code: string; message: string } | null> {
  const me = request.user as AuthUser
  if (ownerId === me.id) return null
  if (OWN_ONLY.some((r) => r.test(request.url))) return null
  if (!/^[0-9a-f-]{36}$/i.test(ownerId)) return { status: 400, code: 'BAD_REQUEST', message: 'Compartilhamento inválido.' }
  const [share] = await db
    .select({ permission: accountShares.permission, username: users.username })
    .from(accountShares)
    .innerJoin(users, eq(users.id, accountShares.ownerId))
    .where(and(eq(accountShares.ownerId, ownerId), eq(accountShares.memberId, me.id)))
    .limit(1)
  if (!share) return { status: 403, code: 'SHARE_NOT_FOUND', message: 'Você não tem mais acesso a essas finanças.' }
  const permission: SharePermission = share.permission === 'editar' ? 'editar' : 'ver'
  if (permission === 'ver' && request.method !== 'GET' && request.method !== 'HEAD') {
    return { status: 403, code: 'READ_ONLY', message: 'Você só tem permissão para ver estas finanças.' }
  }
  request.user = {
    id: ownerId,
    username: share.username,
    isAdmin: false,
    sharedFrom: { realUserId: me.id, realUsername: me.username, permission },
  } satisfies AuthUser
  return null
}

export async function listShares(userId: string): Promise<{ given: ShareInfo[]; received: ShareInfo[] }> {
  const rows = await db
    .select({
      id: accountShares.id,
      permission: accountShares.permission,
      createdAt: accountShares.createdAt,
      ownerId: accountShares.ownerId,
      memberId: accountShares.memberId,
      ownerUsername: sql<string>`(SELECT username FROM users WHERE id = ${accountShares.ownerId})`,
      memberUsername: sql<string>`(SELECT username FROM users WHERE id = ${accountShares.memberId})`,
    })
    .from(accountShares)
    .where(or(eq(accountShares.ownerId, userId), eq(accountShares.memberId, userId)))
  const list: ShareInfo[] = rows.map((r) => ({
    ...r,
    permission: r.permission === 'editar' ? 'editar' : 'ver',
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
  }))
  return { given: list.filter((s) => s.ownerId === userId), received: list.filter((s) => s.memberId === userId) }
}

export async function createShare(ownerId: string, username: string, permission: SharePermission): Promise<ShareInfo> {
  const [member] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username.trim()})`)
    .limit(1)
  if (!member) throw makeError(404, 'USER_NOT_FOUND', 'Não encontrei um usuário com esse nome. A pessoa precisa ter uma conta no app.')
  if (member.id === ownerId) throw makeError(422, 'VALIDATION_ERROR', 'Você não pode compartilhar com você mesmo.')
  await db
    .insert(accountShares)
    .values({ ownerId, memberId: member.id, permission })
    .onConflictDoUpdate({ target: [accountShares.ownerId, accountShares.memberId], set: { permission } })
  return (await listShares(ownerId)).given.find((s) => s.memberId === member.id)!
}

export async function updateShare(id: string, ownerId: string, permission: SharePermission): Promise<void> {
  const r = await db.update(accountShares).set({ permission }).where(and(eq(accountShares.id, id), eq(accountShares.ownerId, ownerId))).returning({ id: accountShares.id })
  if (r.length === 0) throw makeError(404, 'NOT_FOUND', 'Compartilhamento não encontrado.')
}

/** O dono remove o acesso, ou quem foi convidado sai. */
export async function deleteShare(id: string, userId: string): Promise<void> {
  const r = await db
    .delete(accountShares)
    .where(and(eq(accountShares.id, id), or(eq(accountShares.ownerId, userId), eq(accountShares.memberId, userId))))
    .returning({ id: accountShares.id })
  if (r.length === 0) throw makeError(404, 'NOT_FOUND', 'Compartilhamento não encontrado.')
}
