import type { FastifyPluginAsync } from 'fastify'
import { getUserId } from '../lib/auth.js'
import { getPluggyStatus, linkPluggyItem, mapPluggyAccount, unlinkPluggyItem, syncPluggyForUser } from '../services/pluggyService.js'

const pluggyRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/pluggy', async (request, reply) => reply.send(await getPluggyStatus(getUserId(request))))

  app.post('/api/pluggy/items', async (request, reply) => {
    const { itemId } = (request.body ?? {}) as { itemId?: string }
    return reply.status(201).send(await linkPluggyItem(getUserId(request), String(itemId ?? '')))
  })

  app.delete('/api/pluggy/items/:itemId', async (request, reply) => {
    const { itemId } = request.params as { itemId: string }
    await unlinkPluggyItem(getUserId(request), itemId)
    return reply.status(204).send()
  })

  app.put('/api/pluggy/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { accountId } = (request.body ?? {}) as { accountId?: string | null }
    await mapPluggyAccount(getUserId(request), id, accountId || null)
    return reply.status(204).send()
  })

  app.post('/api/pluggy/sync', async (request, reply) => reply.send(await syncPluggyForUser(getUserId(request))))
}

export default pluggyRoutes
