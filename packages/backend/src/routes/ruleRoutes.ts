import type { FastifyPluginAsync } from 'fastify'
import { listRules, createRule, updateRule, deleteRule, applyRulesToExisting, loadRuleMatcher } from '../services/ruleService.js'
import { getUserId } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { createRuleSchema, updateRuleSchema, applyRulesSchema, idParamSchema } from '../lib/schemas.js'
import { z } from 'zod'

const matchQuerySchema = z.object({ description: z.string().trim().min(1).max(255) })

const ruleRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/rules', async (request, reply) => {
    return reply.send(await listRules(getUserId(request)))
  })

  app.post('/api/rules', async (request, reply) => {
    const body = parse(createRuleSchema, request.body)
    return reply.status(201).send(await createRule(body, getUserId(request)))
  })

  app.put('/api/rules/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const body = parse(updateRuleSchema, request.body)
    return reply.send(await updateRule(id, body, getUserId(request)))
  })

  app.delete('/api/rules/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    await deleteRule(id, getUserId(request))
    return reply.status(204).send()
  })

  // Aplica as regras aos lançamentos já existentes
  app.post('/api/rules/apply', async (request, reply) => {
    const body = parse(applyRulesSchema, request.body ?? {})
    const updated = await applyRulesToExisting(getUserId(request), body.onlyUncategorized ?? true)
    return reply.send({ updated })
  })

  // Qual regra casa com uma descrição (usado no formulário de lançamento)
  app.get('/api/rules/match', async (request, reply) => {
    const { description } = parse(matchQuerySchema, request.query)
    const match = await loadRuleMatcher(getUserId(request))
    return reply.send({ match: match(description) })
  })
}

export default ruleRoutes
