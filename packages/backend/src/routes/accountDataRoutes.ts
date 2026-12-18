import type { FastifyPluginAsync } from 'fastify'
import { eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import { users } from '../db/schema.js'
import { getAuthUser, getRealUserId } from '../lib/auth.js'
import { exportUserData, restoreUserData, type Backup } from '../services/userDataService.js'
import { todayISO } from '../lib/dates.js'

const accountDataRoutes: FastifyPluginAsync = async (app) => {
  // Backup completo (JSON) de todos os dados do usuário
  app.get('/api/backup', async (request, reply) => {
    const user = getAuthUser(request)
    const backup = await exportUserData(user.id, user.username)
    reply.header('Content-Disposition', `attachment; filename="financeiro-backup-${todayISO()}.json"`)
    return reply.send(backup)
  })

  // Restaura um backup (substitui tudo). Só na própria conta.
  app.post('/api/backup/restore', { bodyLimit: 50 * 1024 * 1024 }, async (request, reply) => {
    const body = request.body as { confirm?: string; backup?: Backup }
    if (body?.confirm !== 'RESTAURAR') {
      return reply.status(422).send({ code: 'CONFIRM_REQUIRED', message: 'Digite RESTAURAR para confirmar.' })
    }
    const counts = await restoreUserData(getRealUserId(request), body.backup as Backup)
    return reply.send({ restored: counts })
  })

  // Primeiros passos concluídos (ou dispensados)
  app.put('/api/onboarding/done', async (request, reply) => {
    await db.update(users).set({ onboardingDone: true }).where(eq(users.id, getRealUserId(request)))
    return reply.status(204).send()
  })
}

export default accountDataRoutes
