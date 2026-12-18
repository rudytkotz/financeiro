import type { FastifyPluginAsync } from 'fastify'
import { listAccounts, createAccount, updateAccount, deleteAccount, getAccountsSummary, getAccountsOverviewSummary, reconcileAccount } from '../services/accountService.js'
import { getInvoice, listInvoices, payInvoice } from '../services/invoiceService.js'
import { getUserId } from '../lib/auth.js'
import { parse } from '../lib/validation.js'
import { createAccountSchema, updateAccountSchema, idParamSchema, invoiceQuerySchema, invoicesQuerySchema, payInvoiceSchema, reconcileSchema } from '../lib/schemas.js'

const accountRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/accounts', async (request, reply) => {
    return reply.send(await listAccounts(getUserId(request)))
  })

  // Resumo agregado por conta (saldo + investido + atividade)
  app.get('/api/accounts/summary', async (request, reply) => {
    return reply.send(await getAccountsSummary(getUserId(request)))
  })

  app.get('/api/accounts/overview', async (request, reply) => {
    return reply.send(await getAccountsOverviewSummary(getUserId(request)))
  })

  app.post('/api/accounts', async (request, reply) => {
    const data = parse(createAccountSchema, request.body)
    const account = await createAccount(data, getUserId(request))
    return reply.status(201).send(account)
  })

  app.put('/api/accounts/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const data = parse(updateAccountSchema, request.body)
    const account = await updateAccount(id, data, getUserId(request))
    return reply.send(account)
  })

  app.delete('/api/accounts/:id', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    await deleteAccount(id, getUserId(request))
    return reply.status(204).send()
  })

  // Fatura de um cartão de crédito para um mês de vencimento
  app.get('/api/accounts/invoice', async (request, reply) => {
    const { accountId, month } = parse(invoiceQuerySchema, request.query)
    return reply.send(await getInvoice(accountId, month, getUserId(request)))
  })

  // Linha do tempo das faturas (anterior, aberta e próximas) + limite disponível
  app.get('/api/accounts/:id/invoices', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const { months } = parse(invoicesQuerySchema, request.query)
    return reply.send(await listInvoices(id, getUserId(request), months ?? 6))
  })

  // Paga (total ou parcialmente) uma fatura: transferência da conta para o cartão
  app.post('/api/accounts/:id/invoice/pay', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const body = parse(payInvoiceSchema, request.body)
    return reply.send(await payInvoice(id, body, getUserId(request)))
  })

  // Conferir saldo com o banco: cria ajuste se houver diferença
  app.post('/api/accounts/:id/reconcile', async (request, reply) => {
    const { id } = parse(idParamSchema, request.params)
    const { balance, date } = parse(reconcileSchema, request.body)
    return reply.send(await reconcileAccount(id, balance, getUserId(request), date))
  })
}

export default accountRoutes
