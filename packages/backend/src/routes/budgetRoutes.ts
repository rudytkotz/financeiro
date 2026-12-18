import type { FastifyPluginAsync } from 'fastify'
import { getBudgets, setBudget, setBudgetCap, applyBudgetSuggestions } from '../services/budgetService.js'
import { getUserId } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { monthQuerySchema, setBudgetSchema, setBudgetCapSchema } from '../lib/schemas.js'

const budgetRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/budgets', async (request, reply) => {
    const { month } = parse(monthQuerySchema, request.query)
    return reply.send(await getBudgets(month, getUserId(request)))
  })

  // Teto de uma categoria a partir do mês (vale até ser alterado)
  app.put('/api/budgets', async (request, reply) => {
    const { categoryId, month, amount, rollover } = parse(setBudgetSchema, request.body)
    await setBudget(categoryId, month, amount, getUserId(request), rollover)
    return reply.send(await getBudgets(month, getUserId(request)))
  })

  // Teto geral do mês
  app.put('/api/budgets/cap', async (request, reply) => {
    const { month, amount } = parse(setBudgetCapSchema, request.body)
    await setBudgetCap(month, amount, getUserId(request))
    return reply.send(await getBudgets(month, getUserId(request)))
  })

  // Preenche as categorias sem teto com a média dos 3 meses anteriores
  app.post('/api/budgets/suggestions', async (request, reply) => {
    const { month } = parse(monthQuerySchema, request.body)
    await applyBudgetSuggestions(month, getUserId(request))
    return reply.send(await getBudgets(month, getUserId(request)))
  })
}

export default budgetRoutes
