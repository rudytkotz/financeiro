import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { listShares, createShare, updateShare, deleteShare } from '../services/shareService.js'
import { getRealUserId } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { idParamSchema } from '../lib/schemas.js'

const createSchema = z.object({ username: z.string().trim().min(1).max(50), permission: z.enum(['ver', 'editar']) })
const updateSchema = z.object({ permission: z.enum(['ver', 'editar']) })

const shareRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/shares', async (request, reply) => reply.send(await listShares(getRealUserId(request))))

  app.post('/api/shares', async (request, reply) => {
    const { username, permission } = parse(createSchema, request.body)
    return reply.status(201).send(await createShare(getRealUserId(request), username, permission))
  })

  app.put('/api/shares/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const { permission } = parse(updateSchema, request.body)
    await updateShare(id, getRealUserId(request), permission)
    return reply.status(204).send()
  })

  app.delete('/api/shares/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    await deleteShare(id, getRealUserId(request))
    return reply.status(204).send()
  })
}

export default shareRoutes
