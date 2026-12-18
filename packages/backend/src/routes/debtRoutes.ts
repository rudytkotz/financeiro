import type { FastifyPluginAsync } from 'fastify'
import { listDebts, getDebt, createDebt, updateDebt, deleteDebt, simulatePrepayment, addPrepayment } from '../services/debtService.js'
import { getUserId } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { createDebtSchema, updateDebtSchema, prepaymentSchema, idParamSchema } from '../lib/schemas.js'

const debtRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/debts', async (request, reply) => reply.send(await listDebts(getUserId(request))))

  app.get('/api/debts/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    return reply.send(await getDebt(id, getUserId(request)))
  })

  app.post('/api/debts', async (request, reply) => {
    const data = parse(createDebtSchema, request.body)
    return reply.status(201).send(await createDebt(data, getUserId(request)))
  })

  app.put('/api/debts/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const data = parse(updateDebtSchema, request.body)
    return reply.send(await updateDebt(id, data, getUserId(request)))
  })

  app.delete('/api/debts/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    await deleteDebt(id, getUserId(request))
    return reply.status(204).send()
  })

  // Simula uma amortização extra (não grava)
  app.post('/api/debts/:id/simulate', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const { amount, mode } = parse(prepaymentSchema, request.body)
    return reply.send(await simulatePrepayment(id, amount, mode, getUserId(request)))
  })

  // Registra a amortização extra
  app.post('/api/debts/:id/prepay', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const data = parse(prepaymentSchema, request.body)
    return reply.send(await addPrepayment(id, data, getUserId(request)))
  })
}

export default debtRoutes
