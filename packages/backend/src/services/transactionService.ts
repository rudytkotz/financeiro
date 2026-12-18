import { eq, and, gte, lte, desc, asc, or, isNull, inArray, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { transactions, categories, dependents, imports } from '../db/schema.js'
import type { Transaction } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { assertAccountOwnership, assertDependentOwnership } from '../lib/ownership.js'
import { randomUUID } from 'node:crypto'
import { todayISO } from '../lib/dates.js'
import { listUnpaidInvoices, type InvoiceDue } from './invoiceService.js'

export type { ServiceError }

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ListTransactionsParams {
  month?: string        // YYYY-MM
  categoryId?: string
  startDate?: string    // YYYY-MM-DD
  endDate?: string      // YYYY-MM-DD
  sort?: 'amount_desc' | 'date_desc'
}

export interface ListTransactionsResult {
  transactions: Transaction[]
  total: number
}

export interface CreateTransactionData {
  date: string
  description: string
  amount: number
  categoryId: string | null
  dependentId?: string | null
  accountId?: string | null
  operationType?: 'despesa' | 'reembolso'
  kind?: 'despesa' | 'receita'  // receita = entrada de dinheiro
  installmentTotal?: number  // 1 ou undefined = sem parcelamento; 2–24 = número de parcelas
  paymentMethod?: string
  tags?: string | null
  attachmentUrl?: string | null
  attachmentName?: string | null
  /** Pago (true) ou a pagar/receber (false). Ausente: pago se a data já chegou ou se é cartão. */
  paid?: boolean
}

export interface UpdateTransactionData {
  date?: string
  description?: string
  amount?: number
  categoryId?: string | null
  dependentId?: string | null
  accountId?: string | null
  paymentMethod?: string
  operationType?: 'despesa' | 'reembolso'
  kind?: 'despesa' | 'receita'
  tags?: string | null
  attachmentUrl?: string | null
  attachmentName?: string | null
  paid?: boolean
  paidAt?: string | null
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

function isValidDate(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false
  const d = new Date(value + 'T00:00:00Z')
  return !isNaN(d.getTime()) && d.toISOString().startsWith(value)
}

/** A conta informada é um cartão de crédito? */
async function isCardAccount(accountId: string | null | undefined, userId?: string): Promise<boolean> {
  if (!accountId) return false
  const [acc] = await db
    .select({ type: accountsTable.type })
    .from(accountsTable)
    .where(userId ? and(eq(accountsTable.id, accountId), eq(accountsTable.userId, userId)) : eq(accountsTable.id, accountId))
    .limit(1)
  return acc?.type === 'cartao'
}

/**
 * Status padrão de um lançamento quando o usuário não informa:
 *  - compra no cartão (conta cartão) conta como realizada: quem fica "a pagar"
 *    é a fatura, não cada compra;
 *  - fora do cartão, fica pago se a data já chegou e a pagar se é futura.
 */
export function defaultPaid(date: string, isCard: boolean, today: string = todayISO()): boolean {
  return isCard || date <= today
}

// ---------------------------------------------------------------------------
// TransactionService
// ---------------------------------------------------------------------------

/**
 * Lista transações com filtros opcionais e retorna o total (soma dos amounts).
 *
 * Filtros:
 *  - month (YYYY-MM): filtra entre primeiro e último dia do mês
 *  - categoryId: filtra por categoria
 *  - startDate/endDate: filtra por intervalo de datas (ambos devem ser fornecidos e startDate <= endDate)
 *  - sort: 'amount_desc' ordena por amount DESC; 'date_desc' (padrão) ordena por date DESC
 */
export async function listTransactions(params: ListTransactionsParams = {}, userId?: string): Promise<ListTransactionsResult> {
  const { month, categoryId, startDate, endDate, sort } = params
  const conditions: ReturnType<typeof eq>[] = []

  // Filtra estritamente pelas transações do usuário (isolamento total)
  if (userId) {
    conditions.push(eq(transactions.userId, userId))
  }

  // Oculta transações na lixeira (soft delete)
  conditions.push(isNull(transactions.deletedAt))

  // Filtro por mês: usar referenceMonth diretamente
  if (month) {
    conditions.push(eq(transactions.referenceMonth, month))
  }

  // Filtro por categoria
  if (categoryId) {
    // Categoria mãe inclui as subcategorias
    conditions.push(sql`(${transactions.categoryId} = ${categoryId} OR ${transactions.categoryId} IN (SELECT id FROM categories WHERE parent_id = ${categoryId}))`)
  }

  // Filtro por intervalo de datas
  if (startDate && endDate) {
    if (isValidDate(startDate) && isValidDate(endDate) && startDate <= endDate) {
      conditions.push(gte(transactions.date, startDate))
      conditions.push(lte(transactions.date, endDate))
    }
    // Se startDate > endDate ou datas inválidas, ignora o filtro
  }

  // Determinar ordenação
  const orderBy = sort === 'amount_desc'
    ? desc(transactions.amount)
    : desc(transactions.date)

  // Construir a query com condições
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined

  const result = await db
    .select()
    .from(transactions)
    .where(whereClause)
    .orderBy(orderBy)

  // Total líquido de saídas: despesas somam, reembolsos e receitas subtraem
  // (receita é gravada positiva, então entra com o sinal invertido)
  const total = result
    .filter((t) => t.kind === 'despesa' || t.kind === 'receita')
    .reduce((sum, t) => sum + (t.kind === 'receita' ? -t.amount : t.amount), 0)

  return { transactions: result, total }
}

/**
 * Cria uma nova transação manual.
 *
 * Validações:
 *  - date: obrigatório, formato YYYY-MM-DD
 *  - description: obrigatório, máximo 255 caracteres
 *  - amount: obrigatório, diferente de zero, máx abs 999999999 centavos
 *    - positivo para despesas, negativo para reembolsos
 *  - operationType: opcional — 'despesa' (padrão) ou 'reembolso'
 *    - se 'reembolso', o amount é automaticamente negado (valor absoluto)
 *    - se 'despesa', o amount é sempre positivo
 *  - categoryId: obrigatório, deve existir no banco
 */
export interface CreateTransactionOptions {
  /** origem do lançamento (padrão: manual) */
  source?: 'manual' | 'telegram'
  /** marca para a caixa "Para revisar" */
  needsReview?: boolean
  /** permite lançar sem categoria (Telegram); o app sempre exige */
  allowUncategorized?: boolean
}

export async function createTransaction(
  data: CreateTransactionData,
  userId?: string,
  opts: CreateTransactionOptions = {},
): Promise<Transaction> {
  const source = opts.source ?? 'manual'
  const needsReview = opts.needsReview ?? false
  const { date, description, categoryId, operationType, paymentMethod } = data
  const kind = data.kind === 'receita' ? 'receita' : 'despesa'
  let { amount } = data
  // Aplicar sinal baseado no tipo de operação
  if (kind === 'receita') {
    // Receita: valor sempre positivo (representa entrada)
    amount = Math.abs(amount)
  } else if (operationType === 'reembolso') {
    // Reembolso: garantir que o valor seja negativo
    amount = -Math.abs(amount)
  } else {
    // Despesa (padrão): garantir que o valor seja positivo
    amount = Math.abs(amount)
  }

  // Validar date
  if (!date || !isValidDate(date)) {
    throw makeError(422, 'VALIDATION_ERROR', 'A data é obrigatória e deve estar no formato YYYY-MM-DD.')
  }

  // Validar description
  const trimmedDesc = description?.trim() ?? ''
  if (!trimmedDesc) {
    throw makeError(422, 'VALIDATION_ERROR', 'A descrição é obrigatória.')
  }
  if (trimmedDesc.length > 255) {
    throw makeError(422, 'VALIDATION_ERROR', 'A descrição deve ter no máximo 255 caracteres.')
  }

  // Validar amount (após aplicar sinal)
  if (amount == null || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 999999999) {
    throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser um inteiro diferente de zero (máx R$ 9.999.999,99).')
  }

  // Validar categoryId
  if (!categoryId && !opts.allowUncategorized) {
    throw makeError(422, 'VALIDATION_ERROR', 'A categoria é obrigatória.')
  }

  if (categoryId) {
    const [category] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(userId ? and(eq(categories.id, categoryId), eq(categories.userId, userId)) : eq(categories.id, categoryId))
      .limit(1)

    if (!category) {
      throw makeError(422, 'CATEGORY_NOT_FOUND', 'Categoria não encontrada.')
    }
  }

  // Garantir que conta e dependente (se informados) pertencem ao usuário
  if (userId) {
    await assertAccountOwnership(data.accountId, userId)
    await assertDependentOwnership(data.dependentId, userId)
  }

  // Validar installmentTotal (se fornecido). Receita é sempre à vista.
  const parsedInstallments = kind === 'receita' ? 1 : (data.installmentTotal ?? 1)
  if (!Number.isInteger(parsedInstallments) || parsedInstallments < 1 || parsedInstallments > 24) {
    throw makeError(422, 'VALIDATION_ERROR', 'O número de parcelas deve ser entre 1 e 24.')
  }

  // Status pago / a pagar
  const isCard = await isCardAccount(data.accountId, userId)
  const today = todayISO()
  const paidFor = (rowDate: string, index: number): boolean => {
    if (index === 0 && data.paid !== undefined) return data.paid
    // Parcelas futuras: no cartão (ou crédito) ficam realizadas; fora dele, a pagar
    if (index > 0) return isCard || (paymentMethod ?? 'credito') === 'credito' || rowDate <= today
    return defaultPaid(rowDate, isCard, today)
  }

  // Inserir transação (ou múltiplas parcelas)
  if (parsedInstallments === 1) {
    const paid = paidFor(date, 0)
    // Sem parcelamento — inserção simples
    const [created] = await db
      .insert(transactions)
      .values({
        date,
        description: trimmedDesc,
        amount,
        categoryId: categoryId || null,
        dependentId: data.dependentId ?? null,
        accountId: data.accountId ?? null,
        kind,
        source,
        needsReview,
        importId: null,
        referenceMonth: date.substring(0, 7),
        paymentMethod: paymentMethod ?? 'credito',
        tags: data.tags ?? null,
        attachmentUrl: data.attachmentUrl ?? null,
        attachmentName: data.attachmentName ?? null,
        paid,
        paidAt: paid ? (date <= today ? date : today) : null,
        userId: userId ?? null,
      })
      .returning()

    return created
  }

  // Com parcelamento — inserir N registros, um por mês
  const perInstallment = Math.floor(Math.abs(amount) / parsedInstallments)
  const remainder = Math.abs(amount) - perInstallment * parsedInstallments
  const signedPer = amount < 0 ? -perInstallment : perInstallment

  const [baseYear, baseMonth, baseDay] = date.split('-').map(Number)
  // Todas as parcelas desta compra compartilham o mesmo purchaseId
  const purchaseId = randomUUID()

  const rows = Array.from({ length: parsedInstallments }, (_, i) => {
    const d = new Date(baseYear, baseMonth - 1 + i, 1)
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    const day = Math.min(baseDay, lastDay)
    const installDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const refMonth = installDate.substring(0, 7)

    const installAmount = i === 0
      ? (amount < 0 ? -(perInstallment + remainder) : perInstallment + remainder)
      : signedPer

    return {
      date: installDate,
      description: trimmedDesc,
      amount: installAmount,
      categoryId: categoryId || null,
      dependentId: data.dependentId ?? null as string | null,
      accountId: data.accountId ?? null as string | null,
      source,
      needsReview,
      importId: null as string | null,
      referenceMonth: refMonth,
      installmentCurrent: i + 1,
      installmentTotal: parsedInstallments,
      purchaseId,
      paymentMethod: paymentMethod ?? 'credito',
      tags: data.tags ?? null,
      paid: paidFor(installDate, i),
      paidAt: paidFor(installDate, i) ? installDate : null,
      userId: userId ?? null,
    }
  })

  const created = await db
    .insert(transactions)
    .values(rows)
    .returning()

  // Retorna a primeira parcela como resposta principal
  return created[0]
}

/**
 * Aplica `changes` às outras parcelas da mesma compra (mesmo purchaseId e
 * mesmo usuário). Sem purchaseId (compra à vista) não faz nada — nunca
 * "adivinha" parcelas por descrição ou importação, o que alterava outras compras.
 */
async function updateOtherInstallments(
  existing: Pick<Transaction, 'id' | 'purchaseId' | 'userId'>,
  changes: Record<string, unknown>,
): Promise<void> {
  if (!existing.purchaseId) return
  await db
    .update(transactions)
    .set(changes)
    .where(
      and(
        eq(transactions.purchaseId, existing.purchaseId),
        sql`${transactions.id} != ${existing.id}`,
        existing.userId ? eq(transactions.userId, existing.userId) : isNull(transactions.userId),
      ),
    )
}

/**
 * Atualiza uma transação existente.
 * Verifica que a transação pertence ao userId antes de atualizar.
 */
export async function updateTransaction(id: string, data: UpdateTransactionData, userId?: string): Promise<Transaction> {
  // Verificar se a transação existe e pertence ao usuário
  const whereClause = userId
    ? and(eq(transactions.id, id), eq(transactions.userId, userId))
    : eq(transactions.id, id)

  const [existing] = await db
    .select()
    .from(transactions)
    .where(whereClause)
    .limit(1)

  if (!existing) {
    throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')
  }

  const updates: Record<string, unknown> = {}

  // Validar date (se fornecido)
  if (data.date !== undefined) {
    if (!data.date || !isValidDate(data.date)) {
      throw makeError(422, 'VALIDATION_ERROR', 'A data é obrigatória e deve estar no formato YYYY-MM-DD.')
    }
    updates.date = data.date
    // Lançamentos manuais aparecem no mês da própria data: ao mudar a data,
    // o mês de referência acompanha. Importados mantêm o mês da fatura.
    const followsDate = existing.referenceMonth == null || existing.referenceMonth === existing.date.substring(0, 7)
    if (existing.source !== 'csv' && followsDate) {
      updates.referenceMonth = data.date.substring(0, 7)
    }
  }

  // Validar description (se fornecido)
  if (data.description !== undefined) {
    const trimmedDesc = data.description?.trim() ?? ''
    if (!trimmedDesc) {
      throw makeError(422, 'VALIDATION_ERROR', 'A descrição é obrigatória.')
    }
    if (trimmedDesc.length > 255) {
      throw makeError(422, 'VALIDATION_ERROR', 'A descrição deve ter no máximo 255 caracteres.')
    }
    updates.description = trimmedDesc
  }

  // Tipo (despesa/receita). Transferências não mudam de tipo.
  const kindChanged = data.kind !== undefined && existing.kind !== 'transfer' && data.kind !== existing.kind
  const targetKind = kindChanged ? data.kind! : existing.kind
  if (kindChanged) updates.kind = targetKind

  // Aplica o sinal do valor conforme o tipo: receita e despesa são positivas,
  // reembolso é negativo. Transferências mantêm o sinal de cada ponta.
  const applySign = (value: number): number => {
    if (targetKind === 'transfer') return value
    if (targetKind === 'receita') return Math.abs(value)
    if (data.operationType === 'reembolso') return -Math.abs(value)
    if (data.operationType === 'despesa' || kindChanged) return Math.abs(value)
    return value
  }

  // Validar amount (se fornecido)
  if (data.amount !== undefined) {
    const amount = applySign(data.amount)
    if (amount == null || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 999999999) {
      throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser um inteiro diferente de zero (máx R$ 9.999.999,99).')
    }
    updates.amount = amount
  } else if (data.operationType !== undefined || kindChanged) {
    // Tipo de operação mudou mas amount não foi enviado: recalcular o sinal do amount existente
    updates.amount = applySign(existing.amount)
  }

  // Validar categoryId (se fornecido)
  if (data.categoryId !== undefined) {
    if (data.categoryId === null || data.categoryId === '') {
      updates.categoryId = null
    } else {
      const [category] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(userId ? and(eq(categories.id, data.categoryId), eq(categories.userId, userId)) : eq(categories.id, data.categoryId))
        .limit(1)

      if (!category) {
        throw makeError(422, 'CATEGORY_NOT_FOUND', 'Categoria não encontrada.')
      }
      updates.categoryId = data.categoryId
    }
  }

  // Validar paymentMethod (se fornecido)
  if (data.paymentMethod !== undefined) {
    const validMethods = ['credito', 'pix', 'debito', 'dinheiro', 'outros']
    if (!validMethods.includes(data.paymentMethod)) {
      throw makeError(422, 'VALIDATION_ERROR', 'Forma de pagamento inválida.')
    }
    updates.paymentMethod = data.paymentMethod
  }

  // dependentId (se fornecido) — valida ownership
  if (data.dependentId !== undefined) {
    if (userId) await assertDependentOwnership(data.dependentId, userId)
    updates.dependentId = data.dependentId
  }

  // accountId (se fornecido) — valida ownership
  if (data.accountId !== undefined) {
    if (userId) await assertAccountOwnership(data.accountId, userId)
    updates.accountId = data.accountId
  }

  // tags e anexo (se fornecidos)
  if (data.tags !== undefined) updates.tags = data.tags
  if (data.attachmentUrl !== undefined) updates.attachmentUrl = data.attachmentUrl
  if (data.attachmentName !== undefined) updates.attachmentName = data.attachmentName

  // Status pago / a pagar
  if (data.paid !== undefined && existing.kind !== 'transfer') {
    updates.paid = data.paid
    if (!data.paid) {
      updates.paidAt = null
    } else if (data.paidAt !== undefined && data.paidAt !== null) {
      if (!isValidDate(data.paidAt)) {
        throw makeError(422, 'VALIDATION_ERROR', 'A data de pagamento deve estar no formato YYYY-MM-DD.')
      }
      updates.paidAt = data.paidAt
    } else if (!existing.paid || !existing.paidAt) {
      updates.paidAt = todayISO()
    }
  }

  // Editar um lançamento é revisá-lo
  if (existing.needsReview) updates.needsReview = false

  // Atualizar com updatedAt
  updates.updatedAt = new Date()

  const [updated] = await db
    .update(transactions)
    .set(updates)
    .where(userId
      ? and(eq(transactions.id, id), eq(transactions.userId, userId))
      : eq(transactions.id, id))
    .returning()

  // Propagar categoria, dependente, conta e forma de pagamento para as demais
  // parcelas DA MESMA COMPRA (mesmo purchaseId). Só propaga o que de fato
  // mudou: o formulário de edição envia todos os campos, e reenviar o valor
  // atual não deve sobrescrever ajustes feitos em outras parcelas.
  if (existing.purchaseId) {
    const propagateUpdates: Record<string, unknown> = {}
    if (data.categoryId !== undefined && (data.categoryId || null) !== existing.categoryId) {
      propagateUpdates.categoryId = data.categoryId || null
    }
    if (data.dependentId !== undefined && data.dependentId !== existing.dependentId) {
      propagateUpdates.dependentId = data.dependentId
    }
    if (data.accountId !== undefined && data.accountId !== existing.accountId) {
      propagateUpdates.accountId = data.accountId
    }
    if (data.paymentMethod !== undefined && data.paymentMethod !== existing.paymentMethod) {
      propagateUpdates.paymentMethod = data.paymentMethod
    }

    if (Object.keys(propagateUpdates).length > 0) {
      propagateUpdates.updatedAt = new Date()
      await updateOtherInstallments(existing, propagateUpdates)
    }
  }

  return updated
}

/**
 * Remove uma transação por id.
 * Verifica que a transação pertence ao userId antes de deletar.
 */
export async function deleteTransaction(id: string, userId?: string): Promise<void> {
  const whereClause = userId
    ? and(eq(transactions.id, id), eq(transactions.userId, userId))
    : eq(transactions.id, id)

  const [existing] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(whereClause)
    .limit(1)

  if (!existing) {
    throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')
  }

  // Soft delete: marca como excluída (vai para a lixeira), não apaga de fato
  await db.update(transactions)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(userId ? and(eq(transactions.id, id), eq(transactions.userId, userId)) : eq(transactions.id, id))
}

/**
 * Lista as transações na lixeira (soft-deleted) do usuário.
 */
export async function listDeletedTransactions(userId: string): Promise<Transaction[]> {
  return db
    .select()
    .from(transactions)
    .where(and(eq(transactions.userId, userId), sql`${transactions.deletedAt} IS NOT NULL`))
    .orderBy(desc(transactions.deletedAt))
}

/**
 * Restaura uma transação da lixeira.
 */
export async function restoreTransaction(id: string, userId: string): Promise<void> {
  const [existing] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .limit(1)
  if (!existing) throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')

  await db.update(transactions)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
}

/**
 * Exclui permanentemente uma transação da lixeira.
 */
export async function purgeTransaction(id: string, userId: string): Promise<void> {
  await db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
}

/**
 * Remove todas as transações de um determinado mês (YYYY-MM).
 * Inclui transações com date naquele mês E transações vinculadas a importações daquele mês.
 */
export async function deleteAllByMonth(month: string, userId?: string): Promise<number> {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    throw makeError(422, 'VALIDATION_ERROR', 'Mês inválido. Formato esperado: YYYY-MM.')
  }

  const conditions = [eq(transactions.referenceMonth, month)]
  if (userId) conditions.push(eq(transactions.userId, userId))

  const finalFilter = conditions.length > 1 ? and(...conditions)! : conditions[0]

  const result = await db
    .delete(transactions)
    .where(finalFilter)
    .returning({ id: transactions.id })

  // Also delete the import records for that month + user
  if (userId) {
    await db.delete(imports).where(and(eq(imports.referenceMonth, month), eq(imports.userId, userId)))
  } else {
    await db.delete(imports).where(eq(imports.referenceMonth, month))
  }

  return result.length
}

// ---------------------------------------------------------------------------
// Dependent association
// ---------------------------------------------------------------------------

export interface AssociateDependentData {
  dependentId: string | null
  force?: boolean
}

export interface AssociateDependentConflict {
  code: 'REQUIRES_CONFIRMATION'
  requiresConfirmation: true
  message: string
}

/**
 * Associa ou desassocia um dependente a uma transação.
 *
 * Regras:
 *  - Se dependentId = null → desassocia (set dependent_id = null)
 *  - Se a transação já tem dependente diferente do novo e force !== true → retorna conflito (409)
 *  - Se force = true ou transação sem dependente → associa
 *  - dependentId deve referenciar um dependente existente (422 se não)
 */
export async function associateDependent(
  id: string,
  data: AssociateDependentData,
  userId?: string
): Promise<{ transaction: Transaction } | { conflict: AssociateDependentConflict }> {
  const { dependentId, force } = data

  // Buscar a transação (restrita ao usuário)
  const txWhere = userId
    ? and(eq(transactions.id, id), eq(transactions.userId, userId))
    : eq(transactions.id, id)

  const [existing] = await db
    .select()
    .from(transactions)
    .where(txWhere)
    .limit(1)

  if (!existing) {
    throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')
  }

  // Desassociar
  if (dependentId === null) {
    const [updated] = await db
      .update(transactions)
      .set({ dependentId: null, updatedAt: new Date() })
      .where(userId ? and(eq(transactions.id, id), eq(transactions.userId, userId)) : eq(transactions.id, id))
      .returning()

    // Propagar para as demais parcelas da mesma compra
    await updateOtherInstallments(existing, { dependentId: null, updatedAt: new Date() })

    return { transaction: updated }
  }

  // Verificar se o dependente existe E pertence ao usuário
  const dependentConditions = [eq(dependents.id, dependentId)]
  if (userId) {
    dependentConditions.push(eq(dependents.userId, userId))
  }
  const [dependent] = await db
    .select({ id: dependents.id })
    .from(dependents)
    .where(and(...dependentConditions))
    .limit(1)

  if (!dependent) {
    throw makeError(422, 'DEPENDENT_NOT_FOUND', 'Dependente não encontrado.')
  }

  // Verificar conflito: transação já tem dependente diferente
  if (existing.dependentId && existing.dependentId !== dependentId && !force) {
    return {
      conflict: {
        code: 'REQUIRES_CONFIRMATION',
        requiresConfirmation: true,
        message: 'Esta transação já está associada a outro dependente. Deseja substituir a associação?',
      },
    }
  }

  // Associar
  const [updated] = await db
    .update(transactions)
    .set({ dependentId, updatedAt: new Date() })
    .where(userId ? and(eq(transactions.id, id), eq(transactions.userId, userId)) : eq(transactions.id, id))
    .returning()

  // Propagar para as demais parcelas da mesma compra
  await updateOtherInstallments(existing, { dependentId, updatedAt: new Date() })

  return { transaction: updated }
}

// ---------------------------------------------------------------------------
// Transferências entre contas
// ---------------------------------------------------------------------------

import { accounts as accountsTable } from '../db/schema.js'

export interface CreateTransferData {
  fromAccountId: string
  toAccountId: string
  amount: number        // centavos, positivo
  date: string          // YYYY-MM-DD
  description?: string
}

export interface TransferResult {
  transferId: string
  from: Transaction
  to: Transaction
}

/**
 * Cria uma transferência entre duas contas do usuário.
 *
 * Gera duas transações pareadas por transferId e marcadas com kind 'transfer':
 *  - Saída na conta de origem (amount positivo → reduz o saldo da origem)
 *  - Entrada na conta de destino (amount negativo → aumenta o saldo do destino)
 *
 * O kind 'transfer' mantém esses lançamentos fora dos totais de despesas e
 * receitas nos relatórios (que somam apenas 'despesa' e 'receita').
 */
export async function createTransfer(data: CreateTransferData, userId: string): Promise<TransferResult> {
  const { fromAccountId, toAccountId } = data

  if (!fromAccountId || !toAccountId) {
    throw makeError(422, 'VALIDATION_ERROR', 'Informe a conta de origem e a de destino.')
  }
  if (fromAccountId === toAccountId) {
    throw makeError(422, 'VALIDATION_ERROR', 'A origem e o destino devem ser contas diferentes.')
  }
  if (!data.date || !isValidDate(data.date)) {
    throw makeError(422, 'VALIDATION_ERROR', 'A data é obrigatória e deve estar no formato YYYY-MM-DD.')
  }
  const amount = Math.abs(data.amount)
  if (!Number.isInteger(amount) || amount === 0 || amount > 999999999) {
    throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser um inteiro positivo (máx R$ 9.999.999,99).')
  }

  // Valida que ambas as contas pertencem ao usuário
  const owned = await db
    .select({ id: accountsTable.id, name: accountsTable.name })
    .from(accountsTable)
    .where(and(eq(accountsTable.userId, userId), or(eq(accountsTable.id, fromAccountId), eq(accountsTable.id, toAccountId))!))

  const fromAcc = owned.find((a) => a.id === fromAccountId)
  const toAcc = owned.find((a) => a.id === toAccountId)
  if (!fromAcc || !toAcc) {
    throw makeError(404, 'NOT_FOUND', 'Conta de origem ou destino não encontrada.')
  }

  const transferId = randomUUID()
  const refMonth = data.date.substring(0, 7)
  const baseDesc = data.description?.trim() || 'Transferência'

  const result = await db.transaction(async (tx) => {
    const [from] = await tx
      .insert(transactions)
      .values({
        date: data.date,
        description: `${baseDesc} → ${toAcc.name}`,
        amount, // positivo: sai da origem (reduz saldo)
        categoryId: null,
        accountId: fromAccountId,
        transferId,
        kind: 'transfer',
        source: 'manual',
        referenceMonth: refMonth,
        paymentMethod: 'outros',
        userId,
      })
      .returning()

    const [to] = await tx
      .insert(transactions)
      .values({
        date: data.date,
        description: `${baseDesc} ← ${fromAcc.name}`,
        amount: -amount, // negativo: entra no destino (aumenta saldo)
        categoryId: null,
        accountId: toAccountId,
        transferId,
        kind: 'transfer',
        source: 'manual',
        referenceMonth: refMonth,
        paymentMethod: 'outros',
        userId,
      })
      .returning()

    return { from, to }
  })

  return { transferId, from: result.from, to: result.to }
}

/**
 * Remove uma transferência (as duas pontas) pelo transferId.
 */
export async function deleteTransfer(transferId: string, userId: string): Promise<void> {
  const legs = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.transferId, transferId), eq(transactions.userId, userId)))

  if (legs.length === 0) {
    throw makeError(404, 'NOT_FOUND', 'Transferência não encontrada.')
  }

  await db.delete(transactions).where(and(eq(transactions.transferId, transferId), eq(transactions.userId, userId)))
}

// ---------------------------------------------------------------------------
// Contas a pagar / a receber
// ---------------------------------------------------------------------------

export interface BillsResult {
  today: string
  invoices: InvoiceDue[]   // faturas de cartão fechadas e não quitadas
  overdue: Transaction[]   // vencidas (data < hoje)
  upcoming: Transaction[]  // de hoje até hoje + days
  totals: {
    overduePay: number      // centavos a pagar vencidos
    overdueReceive: number  // centavos a receber vencidos
    upcomingPay: number
    upcomingReceive: number
  }
}

function addDaysISO(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Lançamentos ainda não pagos (despesas a pagar e receitas a receber):
 * os vencidos e os que vencem nos próximos `days` dias.
 */
export async function listBills(userId: string, days = 7): Promise<BillsResult> {
  const today = todayISO()
  const until = addDaysISO(today, Math.max(0, Math.min(days, 90)))

  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.paid, false),
        inArray(transactions.kind, ['despesa', 'receita']),
        lte(transactions.date, until),
      ),
    )
    .orderBy(asc(transactions.date), asc(transactions.description))

  const overdue = rows.filter((t) => t.date < today)
  const upcoming = rows.filter((t) => t.date >= today)
  const sum = (list: Transaction[], kind: string) =>
    list.filter((t) => t.kind === kind).reduce((s, t) => s + t.amount, 0)

  const invoices = await listUnpaidInvoices(userId, until)

  return {
    today,
    invoices,
    overdue,
    upcoming,
    totals: {
      overduePay: sum(overdue, 'despesa'),
      overdueReceive: sum(overdue, 'receita'),
      upcomingPay: sum(upcoming, 'despesa'),
      upcomingReceive: sum(upcoming, 'receita'),
    },
  }
}

export interface PayTransactionData {
  paidAt?: string            // data do pagamento (padrão: hoje)
  amount?: number            // valor efetivamente pago (centavos, positivo)
  accountId?: string | null  // conta de onde saiu / onde entrou
}

/** Marca um lançamento como pago (ou recebido), opcionalmente ajustando valor e conta. */
export async function payTransaction(id: string, data: PayTransactionData, userId: string): Promise<Transaction> {
  const [existing] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId), isNull(transactions.deletedAt)))
    .limit(1)
  if (!existing) throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')
  if (existing.kind === 'transfer') throw makeError(422, 'VALIDATION_ERROR', 'Transferências não têm status de pagamento.')

  const paidAt = data.paidAt ?? todayISO()
  if (!isValidDate(paidAt)) {
    throw makeError(422, 'VALIDATION_ERROR', 'A data de pagamento deve estar no formato YYYY-MM-DD.')
  }

  const updates: Record<string, unknown> = { paid: true, paidAt, updatedAt: new Date() }
  if (data.amount !== undefined) {
    const abs = Math.abs(data.amount)
    if (!Number.isInteger(abs) || abs === 0 || abs > 999999999) {
      throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser um inteiro diferente de zero (máx R$ 9.999.999,99).')
    }
    // Mantém o sinal do lançamento (reembolso negativo)
    updates.amount = existing.amount < 0 ? -abs : abs
  }
  if (data.accountId !== undefined) {
    await assertAccountOwnership(data.accountId, userId)
    updates.accountId = data.accountId
  }

  const [updated] = await db
    .update(transactions)
    .set(updates)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .returning()
  return updated
}

/** Volta um lançamento para "a pagar". */
export async function unpayTransaction(id: string, userId: string): Promise<Transaction> {
  const [updated] = await db
    .update(transactions)
    .set({ paid: false, paidAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        sql`${transactions.kind} <> 'transfer'`,
      ),
    )
    .returning()
  if (!updated) throw makeError(404, 'NOT_FOUND', 'Transação não encontrada.')
  return updated
}

// ---------------------------------------------------------------------------
// Caixa "Para revisar"
// ---------------------------------------------------------------------------

export interface ReviewResult {
  transactions: Transaction[]
  count: number
}

/**
 * Lançamentos que pedem atenção: marcados para revisão (Telegram, importação)
 * ou sem categoria. Transferências não entram (não têm categoria).
 */
export async function listForReview(userId: string, limit = 300): Promise<ReviewResult> {
  const where = and(
    eq(transactions.userId, userId),
    isNull(transactions.deletedAt),
    inArray(transactions.kind, ['despesa', 'receita']),
    or(eq(transactions.needsReview, true), isNull(transactions.categoryId)),
  )

  const [countRow] = await db
    .select({ count: sql<string>`COUNT(*)` })
    .from(transactions)
    .where(where)

  const rows = await db
    .select()
    .from(transactions)
    .where(where)
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(limit)

  return { transactions: rows, count: Number(countRow?.count ?? 0) }
}

/** Só a contagem (para o selo no menu). */
export async function countForReview(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<string>`COUNT(*)` })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        inArray(transactions.kind, ['despesa', 'receita']),
        or(eq(transactions.needsReview, true), isNull(transactions.categoryId)),
      ),
    )
  return Number(row?.count ?? 0)
}

export interface ReviewBatchData {
  ids: string[]
  categoryId?: string | null
  dependentId?: string | null
}

/**
 * Revisa vários lançamentos de uma vez: aplica categoria/dependente (se
 * informados) e tira a marca de revisão. Lançamentos que continuarem sem
 * categoria seguem na caixa.
 */
export async function reviewTransactions(data: ReviewBatchData, userId: string): Promise<number> {
  const ids = [...new Set(data.ids)]
  if (ids.length === 0) return 0

  const updates: Record<string, unknown> = { needsReview: false, updatedAt: new Date() }
  if (data.categoryId !== undefined) {
    if (data.categoryId) {
      const [category] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, data.categoryId), eq(categories.userId, userId)))
        .limit(1)
      if (!category) throw makeError(422, 'CATEGORY_NOT_FOUND', 'Categoria não encontrada.')
    }
    updates.categoryId = data.categoryId || null
  }
  if (data.dependentId !== undefined) {
    await assertDependentOwnership(data.dependentId, userId)
    updates.dependentId = data.dependentId
  }

  const updated = await db
    .update(transactions)
    .set(updates)
    .where(
      and(
        eq(transactions.userId, userId),
        inArray(transactions.id, ids),
        inArray(transactions.kind, ['despesa', 'receita']),
      ),
    )
    .returning({ id: transactions.id })
  return updated.length
}
