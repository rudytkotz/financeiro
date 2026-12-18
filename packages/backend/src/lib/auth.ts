import type { FastifyRequest } from 'fastify'

/** Payload que armazenamos no JWT. */
export interface AuthUser {
  id: string
  username: string
  isAdmin: boolean
  /** Preenchido quando o usuário está vendo as finanças de outra pessoa */
  sharedFrom?: { realUserId: string; realUsername: string; permission: 'ver' | 'editar' }
}

/**
 * Extrai o usuário autenticado da requisição.
 * Assume que o hook de autenticação já validou o JWT (ver `server.ts`).
 */
export function getAuthUser(request: FastifyRequest): AuthUser {
  return request.user as AuthUser
}

/** Atalho para obter apenas o id do usuário autenticado. */
export function getUserId(request: FastifyRequest): string {
  return getAuthUser(request).id
}

/** Id de quem está logado de verdade (mesmo vendo as finanças de outra pessoa). */
export function getRealUserId(request: FastifyRequest): string {
  const u = getAuthUser(request)
  return u.sharedFrom?.realUserId ?? u.id
}
