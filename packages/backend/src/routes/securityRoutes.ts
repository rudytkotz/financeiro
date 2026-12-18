import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { getAuthUser } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { getSecurityInfo, changePassword, logoutEverywhere, setTwoFactor } from '../services/securityService.js'

const passwordSchema = z.object({ currentPassword: z.string().min(1).max(100), newPassword: z.string().min(1).max(100) })
const twoFactorSchema = z.object({ enabled: z.boolean() })

const securityRoutes: FastifyPluginAsync = async (app) => {
  const tokenFor = (u: { id: string; username: string; isAdmin: boolean }, tv: number) =>
    app.jwt.sign({ id: u.id, username: u.username, isAdmin: u.isAdmin, tv })

  app.get('/api/security', async (request, reply) => reply.send(await getSecurityInfo(getAuthUser(request).id)))

  // Troca a senha e desconecta os outros aparelhos (devolve um token novo para este)
  app.post('/api/security/password', async (request, reply) => {
    const user = getAuthUser(request)
    const { currentPassword, newPassword } = parse(passwordSchema, request.body)
    const tv = await changePassword(user.id, currentPassword, newPassword)
    return reply.send({ token: tokenFor(user, tv) })
  })

  app.post('/api/security/logout-all', async (request, reply) => {
    const user = getAuthUser(request)
    const tv = await logoutEverywhere(user.id)
    return reply.send({ token: tokenFor(user, tv) })
  })

  app.put('/api/security/two-factor', async (request, reply) => {
    const { enabled } = parse(twoFactorSchema, request.body)
    await setTwoFactor(getAuthUser(request).id, enabled)
    return reply.send(await getSecurityInfo(getAuthUser(request).id))
  })
}

export default securityRoutes
