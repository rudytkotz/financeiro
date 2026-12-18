import type { FastifyPluginAsync } from 'fastify'
import {
  calculateReferenceMonth,
  checkDuplicate,
  saveImport,
  overwriteImport,
  listImports,
  resolvePortadorToDependents,
  insertStandaloneTransactions,
  filterDuplicateInstallments,
  filterExistingTransactions,
  suggestCategories,
  type ImportTransaction,
} from '../services/importService.js'
import { loadRuleMatcher } from '../services/ruleService.js'
import { getUserId } from '../lib/auth.js'
import { db } from '../db/index.js'
import { importTemplates } from '../db/schema.js'
import { and, eq } from 'drizzle-orm'
import { parse } from '../lib/validation.js'
import { importTemplateSchema, idParamSchema } from '../lib/schemas.js'
import { offsetMonth, purchaseIdForInstallment } from '../lib/purchase.js'

// ---------------------------------------------------------------------------
// JSON Schema for POST /api/imports body validation
// ---------------------------------------------------------------------------
export const postImportsSchema = {
  body: {
    type: 'object',
    required: ['transactions'],
    properties: {
      transactions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['date', 'description', 'amount'],
          properties: {
            date: { type: 'string' },
            description: { type: 'string' },
            amount: { type: 'number' },
            categoryId: { type: ['string', 'null'] },
            dependentId: { type: ['string', 'null'] },
            portador: { type: ['string', 'null'] },
            installmentCurrent: { type: ['number', 'null'] },
            installmentTotal: { type: ['number', 'null'] },
            source: { type: ['string', 'null'] },
            importId: { type: ['string', 'null'] },
          },
        },
      },
      referenceMonth: { type: 'string' },
      force: { type: 'boolean' },
      accountId: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  },
} as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface ValidationError {
  index: number
  reasons: string[]
}

/**
 * Revalida transações server-side.
 * Retorna as transações válidas e a lista de erros de validação.
 */
export function validateTransactions(
  items: Array<{ date: string; description: string; amount: number; categoryId?: string | null; dependentId?: string | null }>
): { valid: ImportTransaction[]; errors: ValidationError[] } {
  const valid: ImportTransaction[] = []
  const errors: ValidationError[] = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const reasons: string[] = []

    // Validate date (YYYY-MM-DD format)
    if (!item.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
      reasons.push('Data inválida. Formato esperado: YYYY-MM-DD.')
    } else {
      const parsed = new Date(item.date)
      if (isNaN(parsed.getTime())) {
        reasons.push('Data inválida.')
      }
    }

    // Validate description (non-empty)
    if (!item.description || item.description.trim().length === 0) {
      reasons.push('Descrição não pode ser vazia.')
    }

    // Validate amount (non-zero)
    if (typeof item.amount !== 'number' || item.amount === 0) {
      reasons.push('Valor não pode ser zero.')
    }

    // categoryId is optional (user sets it later)

    if (reasons.length > 0) {
      errors.push({ index: i, reasons })
    } else {
      valid.push({
        date: item.date,
        description: item.description.trim(),
        amount: item.amount,
        categoryId: item.categoryId,
        dependentId: item.dependentId ?? null,
        portador: (item as any).portador ?? null,
        installmentCurrent: (item as any).installmentCurrent ?? null,
        installmentTotal: (item as any).installmentTotal ?? null,
      })
    }
  }

  return { valid, errors }
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

const importRoutes: FastifyPluginAsync = async (app) => {
  // POST /api/imports — importar transações
  app.post('/api/imports', { schema: postImportsSchema }, async (request, reply) => {
    const body = request.body as {
      transactions: Array<{
        date: string
        description: string
        amount: number
        categoryId: string
        dependentId?: string | null
      }>
      referenceMonth?: string
      force?: boolean
      accountId?: string | null
    }

    // 1. Revalidar transações server-side
    const { valid, errors } = validateTransactions(body.transactions)

    // Conta/cartão da fatura: aplicada a todas as transações desta importação
    const importAccountId = body.accountId ?? null
    if (importAccountId) {
      for (const t of valid) t.accountId = importAccountId
    }

    if (valid.length === 0) {
      return reply.status(422).send({
        code: 'VALIDATION_ERROR',
        message: 'Nenhuma transação válida fornecida.',
        errors,
      })
    }

    {
      // 2. Resolve portador names to dependent IDs (auto-create if needed)
      const portadorNames = valid
        .map((t) => t.portador)
        .filter((p): p is string => !!p && p.trim().length > 0)

      const portadorMap = await resolvePortadorToDependents(portadorNames, getUserId(request))

      // Assign dependentId based on portador name
      for (const t of valid) {
        if (t.portador && !t.dependentId) {
          const depId = portadorMap.get(t.portador.toLowerCase())
          if (depId) {
            t.dependentId = depId
          }
        }
      }

      // Auto-categorização: preenche a categoria mais usada no histórico para
      // descrições iguais, quando o usuário não definiu uma manualmente.
      const suggestions = await suggestCategories(valid.map((t) => t.description), getUserId(request))
      for (const t of valid) {
        if (!t.categoryId) {
          const sug = suggestions[t.description.trim().toLowerCase()]
          if (sug) t.categoryId = sug
        }
      }

      // Regras automáticas também preenchem dependente e conta vazios
      const ruleFor = await loadRuleMatcher(getUserId(request))
      for (const t of valid) {
        const rule = ruleFor(t.description)
        if (!rule) continue
        if (!t.dependentId && rule.dependentId) t.dependentId = rule.dependentId
        if (!t.accountId && rule.accountId) t.accountId = rule.accountId
      }

      // 3. Usar referenceMonth do payload (escolhido pelo usuário) ou calcular
      const referenceMonth = body.referenceMonth && /^\d{4}-\d{2}$/.test(body.referenceMonth)
        ? body.referenceMonth
        : calculateReferenceMonth(valid)

      // Identificador da compra para cada parcela (o mesmo em todas as parcelas
      // e em importações futuras da mesma compra)
      const userId = getUserId(request)
      for (const t of valid) {
        t.purchaseId = purchaseIdForInstallment(userId, t, referenceMonth)
      }

      // 3b. Expandir parcelas: para cada transação com installment, gerar as parcelas faltantes
      //     em outros meses. Ex: 2/3 no mês X → gerar 1/3 no mês X-1 e 3/3 no mês X+1
      //     Parcelas de outros meses são inseridas SEM importId (não pertencem a este import)
      const otherMonthTransactions: ImportTransaction[] = []
      for (const t of valid) {
        if (t.installmentCurrent && t.installmentTotal && t.installmentTotal > 1) {
          const current = t.installmentCurrent
          const total = t.installmentTotal

          for (let i = 1; i <= total; i++) {
            if (i === current) continue // a parcela original já está em 'valid'

            const monthOffset = i - current
            const targetMonth = offsetMonth(referenceMonth, monthOffset)

            otherMonthTransactions.push({
              date: `${targetMonth}-01`,
              description: t.description,
              amount: t.amount,
              categoryId: t.categoryId,
              dependentId: t.dependentId,
              accountId: t.accountId,
              portador: t.portador,
              installmentCurrent: i,
              installmentTotal: total,
              purchaseId: t.purchaseId,
            })
          }
        }
      }

      const isDuplicate = await checkDuplicate(referenceMonth, userId)
      const overwriting = isDuplicate && body.force === true

      // 'valid' contém apenas as transações do mês corrente (a parcela atual)
      // Filtrar duplicatas: remover parcelas que já existem no banco. Ao
      // sobrescrever o mês, as parcelas da importação antiga não contam (elas
      // serão apagadas e substituídas).
      const transactionsToSave = await filterDuplicateInstallments(
        valid,
        userId,
        overwriting ? { ignoreImportsOfMonth: referenceMonth } : {},
      )

      // Se todas as transações eram duplicatas, inserir somente as de outros meses e retornar
      if (transactionsToSave.length === 0) {
        if (otherMonthTransactions.length > 0) {
          await insertStandaloneTransactions(otherMonthTransactions, getUserId(request))
        }
        return reply.status(200).send({
          referenceMonth,
          transactionCount: 0,
          message: 'Todas as parcelas já estavam cadastradas.',
        })
      }

      let importRecord
      if (isDuplicate && body.force !== true) {
        const newTransactions = await filterExistingTransactions(
          transactionsToSave,
          referenceMonth,
          getUserId(request)
        )

        if (newTransactions.length === 0) {
          if (otherMonthTransactions.length > 0) {
            await insertStandaloneTransactions(otherMonthTransactions, getUserId(request))
          }

          return reply.status(200).send({
            referenceMonth,
            transactionCount: 0,
            message: 'Nenhuma transação nova foi encontrada para importar.',
          })
        }

        importRecord = await saveImport(newTransactions, referenceMonth, getUserId(request))
      } else if (isDuplicate && body.force === true) {
        // 5. Se force = true → chamar overwriteImport
        importRecord = await overwriteImport(referenceMonth, transactionsToSave, getUserId(request))
      } else {
        // 6. Caso contrário → chamar saveImport
        importRecord = await saveImport(transactionsToSave, referenceMonth, getUserId(request))
      }

      // 7. Inserir parcelas de outros meses (sem importId)
      if (otherMonthTransactions.length > 0) {
        await insertStandaloneTransactions(otherMonthTransactions, getUserId(request))
      }

      // 8. Retornar 201 com o registro de importação
      return reply.status(201).send(importRecord)
    }
  })

  // GET /api/imports — histórico de importações do usuário
  app.get('/api/imports', async (request, reply) => {
    const importsList = await listImports(getUserId(request))
    return reply.send(importsList)
  })

  // POST /api/imports/suggest-categories — sugere categorias por histórico
  app.post('/api/imports/suggest-categories', async (request, reply) => {
    const body = request.body as { descriptions?: string[] }
    const descriptions = Array.isArray(body.descriptions) ? body.descriptions.slice(0, 500) : []
    const map = await suggestCategories(descriptions, getUserId(request))
    return reply.send(map)
  })

  // Modelos de importação (colunas de CSV por banco)
  app.get('/api/import-templates', async (request, reply) => {
    const userId = getUserId(request)
    return reply.send(await db.select().from(importTemplates).where(eq(importTemplates.userId, userId)).orderBy(importTemplates.name))
  })

  app.post('/api/import-templates', async (request, reply) => {
    const userId = getUserId(request)
    const { name, signature, mapping } = parse(importTemplateSchema, request.body)
    const [row] = await db
      .insert(importTemplates)
      .values({ name, signature, mapping, userId })
      .onConflictDoUpdate({ target: [importTemplates.userId, importTemplates.signature], set: { name, mapping } })
      .returning()
    return reply.status(201).send(row)
  })

  app.delete('/api/import-templates/:id', async (request, reply) => {
    const userId = getUserId(request)
    const { id } = parse(idParamSchema, request.params)
    await db.delete(importTemplates).where(and(eq(importTemplates.id, id), eq(importTemplates.userId, userId)))
    return reply.status(204).send()
  })
}

export default importRoutes
