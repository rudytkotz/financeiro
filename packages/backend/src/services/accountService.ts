import { eq, and, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { accounts, transactions, investments, recurringTransactions } from '../db/schema.js'
import type { Account } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { getPortfolioSummary, getRvPositions, getRfPositions } from './investmentService.js'
import { assertAccountOwnership, assertDependentOwnership } from '../lib/ownership.js'
import { signedOutflowSql, paidOutflowSql, pendingOutflowSql } from '../lib/money.js'
import { currentMonthISO, todayISO } from '../lib/dates.js'

export type { ServiceError }

export interface AccountWithBalance extends Account {
  currentBalance: number   // centavos: só o que já foi pago/recebido
  projectedBalance: number // centavos: saldo atual ± o que está a pagar/receber até o fim do mês
  pendingOutflow: number   // centavos: saída líquida pendente até o fim do mês (negativo = entra mais do que sai)
}

/** Último dia do mês atual (YYYY-MM-DD) no fuso do app. */
function endOfCurrentMonthISO(): string {
  const [y, m] = currentMonthISO().split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${currentMonthISO()}-${String(last).padStart(2, '0')}`
}

/** Resumo agregado de uma conta: saldo, investimentos vinculados e atividade. */
export interface AccountSummary {
  accountId: string
  currentBalance: number       // centavos
  investedCurrent: number      // centavos (valor atual dos investimentos vinculados)
  investmentCount: number      // nº de ativos vinculados
  transactionCount: number     // nº total de transações vinculadas
  linkedCardCount: number      // nº de cartões filhos (contas com parentAccountId = este)
  cardUsageCurrent: number      // uso real do cartão em despesa (centavos)
  creditLimit: number | null   // limite do cartão (centavos)
  limitUsagePct: number | null // % usado do cartão
}

export interface CreateAccountData {
  name: string
  type?: string
  initialBalance?: number
  color?: string | null
  closingDay?: number | null
  dueDay?: number | null
  creditLimit?: number | null
  parentAccountId?: string | null
  dependentId?: string | null
}

export type UpdateAccountData = Partial<CreateAccountData> & { archived?: boolean }

export interface AccountsOverviewCounts {
  total: number
  operational: number
  archived: number
  cartoes: number
  investimentos: number
}

export interface AccountsOverviewCardsSummary {
  count: number
  totalLimit: number
  totalUsage: number
}

export interface AccountsOverviewInvestmentsSummary {
  linked: number
  orphans: number
}

export interface AccountsOverviewSummary {
  operationalBalance: number
  totalInvested: number
  patrimonio: number
  cards: AccountsOverviewCardsSummary
  investments: AccountsOverviewInvestmentsSummary
  counts: AccountsOverviewCounts
}

const VALID_TYPES = ['corrente', 'poupanca', 'carteira', 'cartao', 'investimento', 'outro']

export function buildAccountsOverviewSummary(input: {
  accounts: Array<{ id: string; type: string; initialBalance: number; archived: boolean; creditLimit?: number | null; currentBalance?: number }>
  totalInvested: number
  cardUsageByAccount?: Map<string, number>
  linkedInvestmentCount?: number
  orphanInvestmentCount?: number
  counts?: AccountsOverviewCounts
}): AccountsOverviewSummary {
  const operationalAccounts = input.accounts.filter(
    (account) => !account.archived && ['corrente', 'poupanca', 'carteira', 'outro'].includes(account.type),
  )

  const cards = input.accounts.filter((account) => !account.archived && account.type === 'cartao')
  const cardUsageByAccount = input.cardUsageByAccount ?? new Map<string, number>()
  const totalUsage = cards.reduce((sum, card) => sum + (cardUsageByAccount.get(card.id) ?? 0), 0)
  const totalLimit = cards.reduce((sum, card) => sum + (card.creditLimit ?? 0), 0)

  const operationalBalance = operationalAccounts.reduce((sum, account) => {
    const current = account.currentBalance ?? account.initialBalance
    return sum + current
  }, 0)

  const counts = input.counts ?? {
    total: input.accounts.length,
    operational: operationalAccounts.length,
    archived: input.accounts.filter((account) => account.archived).length,
    cartoes: cards.length,
    investimentos: input.accounts.filter((account) => !account.archived && account.type === 'investimento').length,
  }

  return {
    operationalBalance,
    totalInvested: input.totalInvested,
    patrimonio: operationalBalance + input.totalInvested,
    cards: {
      count: cards.length,
      totalLimit,
      totalUsage,
    },
    investments: {
      linked: input.linkedInvestmentCount ?? 0,
      orphans: input.orphanInvestmentCount ?? 0,
    },
    counts,
  }
}

export function validateAccountParentLink(
  type: string | undefined,
  parentAccountId: string | null | undefined,
  currentAccountId?: string | null,
): void {
  if (!parentAccountId) return

  if (type !== 'cartao') {
    throw makeError(422, 'VALIDATION_ERROR', 'Cartões só podem ter conta pai.')
  }

  if (currentAccountId && parentAccountId === currentAccountId) {
    throw makeError(422, 'VALIDATION_ERROR', 'Uma conta não pode ser vinculada a si mesma.')
  }
}

export function normalizeAccountParentLink(
  type: string | undefined,
  parentAccountId: string | null | undefined,
): string | null {
  if (!type || type !== 'cartao') return null
  return parentAccountId ?? null
}

function validate(data: CreateAccountData | UpdateAccountData, currentType?: string, currentAccountId?: string) {
  if ('name' in data && data.name !== undefined && !data.name.trim()) {
    throw makeError(422, 'VALIDATION_ERROR', 'O nome da conta é obrigatório.')
  }
  if (data.type !== undefined && !VALID_TYPES.includes(data.type)) {
    throw makeError(422, 'VALIDATION_ERROR', 'Tipo de conta inválido.')
  }

  if (currentType !== undefined || data.type !== undefined || data.parentAccountId !== undefined) {
    const effectiveType = data.type ?? currentType
    const effectiveParentAccountId = data.parentAccountId ?? null
    validateAccountParentLink(effectiveType, effectiveParentAccountId, currentAccountId)
  }
}

/**
 * Lista as contas do usuário com o saldo atual calculado.
 * Saldo = saldo inicial - SUM(signedOutflowSql): despesas reduzem, reembolsos,
 * receitas e entradas de transferência aumentam (ver lib/money.ts).
 */
/**
 * Calcula o valor investido (atual) agrupado por conta/corretora.
 * RV ao valor de mercado (via posições); RF pelo valor aplicado.
 * Retorna um mapa accountId → { value (centavos), count }.
 */
export async function getInvestedByAccount(userId: string): Promise<Map<string, { value: number; count: number }>> {
  const result = new Map<string, { value: number; count: number }>()

  // Renda fixa: valor atualizado estimado por conta (mesmo cálculo da tela de RF)
  const rfPositions = await getRfPositions(userId)
  for (const p of rfPositions) {
    const accId = p.investment.accountId
    if (!accId) continue
    const prev = result.get(accId) ?? { value: 0, count: 0 }
    prev.value += p.currentValue
    prev.count += 1
    result.set(accId, prev)
  }

  // Renda variável: valor atual de mercado por conta (reaproveita posições)
  const rvPositions = await getRvPositions(userId)
  for (const pos of rvPositions) {
    if (pos.quantity <= 0) continue
    const accId = pos.investment.accountId
    if (!accId) continue
    const prev = result.get(accId) ?? { value: 0, count: 0 }
    prev.value += pos.currentvalueTotal ?? pos.investedTotal
    prev.count += 1
    result.set(accId, prev)
  }

  return result
}

export async function listAccounts(userId: string): Promise<AccountWithBalance[]> {
  const list = await db
    .select()
    .from(accounts)
    .where(eq(accounts.userId, userId))
    .orderBy(accounts.name)

  if (list.length === 0) return []

  // Soma de amount por conta (uma query): pago e pendente até o fim do mês
  const sums = await db
    .select({
      accountId: transactions.accountId,
      total: sql<string>`COALESCE(SUM(${paidOutflowSql}), 0)`,
      pending: sql<string>`COALESCE(SUM(${pendingOutflowSql(endOfCurrentMonthISO())}), 0)`,
    })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), sql`${transactions.deletedAt} IS NULL`))
    .groupBy(transactions.accountId)

  const sumByAccount = new Map(sums.map((s) => [s.accountId, Number(s.total)]))
  const pendingByAccount = new Map(sums.map((s) => [s.accountId, Number(s.pending)]))

  // Investido por conta — para contas tipo "investimento", o saldo reflete os ativos
  const investedByAccount = await getInvestedByAccount(userId)

  return list.map((acc) => {
    // movimento positivo = saída líquida (reduz saldo); receitas já entram com sinal invertido
    const movimento = sumByAccount.get(acc.id) ?? 0
    const invested = investedByAccount.get(acc.id)?.value ?? 0
    const pendingOutflow = pendingByAccount.get(acc.id) ?? 0

    // Conta tipo investimento: saldo = investido vinculado + saldo inicial (caixa
    // da corretora não aplicado) - movimentações. Se há ativos vinculados, o
    // valor de mercado domina; senão cai no saldo manual usual.
    if (acc.type === 'investimento' && invested > 0) {
      const currentBalance = acc.initialBalance - movimento + invested
      return { ...acc, currentBalance, projectedBalance: currentBalance - pendingOutflow, pendingOutflow }
    }
    const currentBalance = acc.initialBalance - movimento
    return { ...acc, currentBalance, projectedBalance: currentBalance - pendingOutflow, pendingOutflow }
  })
}

/**
 * Resumo agregado por conta: cruza contas, transações e investimentos para
 * mostrar, em um só lugar, saldo + total investido + atividade por conta.
 * Faz poucas queries (contas, soma/contagem de transações, investimentos).
 */
export async function getAccountsSummary(userId: string): Promise<AccountSummary[]> {
  const list = await db
    .select({
      id: accounts.id,
      type: accounts.type,
      initialBalance: accounts.initialBalance,
      parentAccountId: accounts.parentAccountId,
      creditLimit: accounts.creditLimit,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId))

  if (list.length === 0) return []

  // Soma e contagem de transações por conta (uma query)
  const txAgg = await db
    .select({
      accountId: transactions.accountId,
      total: sql<string>`COALESCE(SUM(${paidOutflowSql}), 0)`,
      count: sql<string>`COUNT(*)`,
    })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), sql`${transactions.deletedAt} IS NULL`))
    .groupBy(transactions.accountId)

  const txByAccount = new Map(txAgg.map((t) => [t.accountId, { total: Number(t.total), count: Number(t.count) }]))

  const cardUsageAgg = await db
    .select({
      accountId: transactions.accountId,
      total: sql<string>`COALESCE(SUM(${signedOutflowSql}), 0)`,
    })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), sql`${transactions.deletedAt} IS NULL`))
    .groupBy(transactions.accountId)
  // Uso do limite = compras - pagamentos/estornos (nunca negativo)
  const cardUsageByAccount = new Map(cardUsageAgg.map((t) => [t.accountId, Math.max(0, Number(t.total))]))

  // Investido por conta (RV a mercado + RF aplicado) — helper compartilhado
  const investedByAccount = await getInvestedByAccount(userId)

  // Contagem de cartões filhos por conta pai
  const linkedCardCount = new Map<string, number>()
  for (const acc of list) {
    if (acc.parentAccountId) {
      linkedCardCount.set(acc.parentAccountId, (linkedCardCount.get(acc.parentAccountId) ?? 0) + 1)
    }
  }

  return list.map((acc) => {
    const tx = txByAccount.get(acc.id) ?? { total: 0, count: 0 }
    const inv = investedByAccount.get(acc.id) ?? { value: 0, count: 0 }
    const cardUsageCurrent = acc.type === 'cartao' ? cardUsageByAccount.get(acc.id) ?? 0 : 0
    const creditLimit = acc.type === 'cartao' ? acc.creditLimit ?? null : null
    const limitUsagePct = creditLimit && creditLimit > 0
      ? Math.round((cardUsageCurrent / creditLimit) * 10000) / 100
      : null

    return {
      accountId: acc.id,
      currentBalance: acc.initialBalance - tx.total,
      investedCurrent: inv.value,
      investmentCount: inv.count,
      transactionCount: tx.count,
      linkedCardCount: linkedCardCount.get(acc.id) ?? 0,
      cardUsageCurrent,
      creditLimit,
      limitUsagePct,
    }
  })
}

export async function getAccountsOverviewSummary(userId: string): Promise<AccountsOverviewSummary> {
  const [allAccounts, portfolio] = await Promise.all([
    listAccounts(userId),
    getPortfolioSummary(userId),
  ])

  const cardUsageByAccount = new Map<string, number>()
  const cardTxAgg = await db
    .select({
      accountId: transactions.accountId,
      total: sql<string>`COALESCE(SUM(${signedOutflowSql}), 0)`,
    })
    .from(transactions)
    .where(and(
      eq(transactions.userId, userId),
      sql`${transactions.deletedAt} IS NULL`,
    ))
    .groupBy(transactions.accountId)

  // Uso do limite = compras - pagamentos/estornos (nunca negativo)
  for (const row of cardTxAgg) {
    if (!row.accountId) continue
    cardUsageByAccount.set(row.accountId, Math.max(0, Number(row.total)))
  }

  const [{ linkedCount }, { orphanCount }] = await Promise.all([
    db
      .select({ linkedCount: sql<number>`COUNT(*)` })
      .from(investments)
      .where(and(eq(investments.userId, userId), sql`${investments.accountId} IS NOT NULL`))
      .then((rows) => ({ linkedCount: Number(rows[0]?.linkedCount ?? 0) })),
    db
      .select({ orphanCount: sql<number>`COUNT(*)` })
      .from(investments)
      .where(and(eq(investments.userId, userId), sql`${investments.accountId} IS NULL`))
      .then((rows) => ({ orphanCount: Number(rows[0]?.orphanCount ?? 0) })),
  ])

  const counts: AccountsOverviewCounts = {
    total: allAccounts.length,
    operational: allAccounts.filter((account) => !account.archived && ['corrente', 'poupanca', 'carteira', 'outro'].includes(account.type)).length,
    archived: allAccounts.filter((account) => account.archived).length,
    cartoes: allAccounts.filter((account) => !account.archived && account.type === 'cartao').length,
    investimentos: allAccounts.filter((account) => !account.archived && account.type === 'investimento').length,
  }

  return buildAccountsOverviewSummary({
    accounts: allAccounts.map((account) => ({
      id: account.id,
      type: account.type,
      initialBalance: account.initialBalance,
      archived: account.archived,
      creditLimit: account.creditLimit,
      currentBalance: account.currentBalance,
    })),
    totalInvested: portfolio.totalInvested,
    cardUsageByAccount,
    linkedInvestmentCount: linkedCount,
    orphanInvestmentCount: orphanCount,
    counts,
  })
}

export async function createAccount(data: CreateAccountData, userId: string): Promise<Account> {
  const normalizedParentAccountId = normalizeAccountParentLink(data.type, data.parentAccountId)
  const safeData = { ...data, parentAccountId: normalizedParentAccountId }

  validate(safeData, safeData.type)
  if (!safeData.name?.trim()) throw makeError(422, 'VALIDATION_ERROR', 'O nome da conta é obrigatório.')

  // Garante que a conta-pai e o dependente informados são do próprio usuário
  await assertAccountOwnership(safeData.parentAccountId, userId)
  await assertDependentOwnership(safeData.dependentId, userId)

  const [created] = await db
    .insert(accounts)
    .values({
      name: safeData.name.trim(),
      type: safeData.type ?? 'corrente',
      initialBalance: safeData.initialBalance ?? 0,
      color: safeData.color ?? null,
      closingDay: safeData.closingDay ?? null,
      dueDay: safeData.dueDay ?? null,
      creditLimit: safeData.creditLimit ?? null,
      parentAccountId: safeData.parentAccountId ?? null,
      dependentId: safeData.dependentId ?? null,
      userId,
    })
    .returning()

  return created
}

export async function updateAccount(id: string, data: UpdateAccountData, userId: string): Promise<Account> {
  const [existing] = await db
    .select({ id: accounts.id, type: accounts.type, parentAccountId: accounts.parentAccountId })
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
    .limit(1)
  if (!existing) throw makeError(404, 'NOT_FOUND', 'Conta não encontrada.')

  const effectiveType = data.type ?? existing.type
  const normalizedParentAccountId = normalizeAccountParentLink(effectiveType, data.parentAccountId ?? existing.parentAccountId)
  const safeData = { ...data, type: effectiveType, parentAccountId: normalizedParentAccountId }

  validate(safeData, existing.type, id)

  const updates: Record<string, unknown> = {}
  if (data.name !== undefined) updates.name = data.name.trim()
  if (data.type !== undefined) updates.type = data.type
  if (data.initialBalance !== undefined) updates.initialBalance = data.initialBalance
  if (data.color !== undefined) updates.color = data.color
  if (data.closingDay !== undefined) updates.closingDay = data.closingDay
  if (data.dueDay !== undefined) updates.dueDay = data.dueDay
  if (data.creditLimit !== undefined) updates.creditLimit = data.creditLimit
  if (effectiveType !== 'cartao') {
    updates.parentAccountId = null
  }

  if (data.parentAccountId !== undefined || (data.type !== undefined && data.type === 'cartao')) {
    await assertAccountOwnership(safeData.parentAccountId, userId)
    updates.parentAccountId = safeData.parentAccountId
  }
  if (data.dependentId !== undefined) {
    await assertDependentOwnership(data.dependentId, userId)
    updates.dependentId = data.dependentId
  }
  if (data.archived !== undefined) updates.archived = data.archived

  const [updated] = await db
    .update(accounts)
    .set(updates)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
    .returning()
  return updated
}

export async function deleteAccount(id: string, userId: string): Promise<void> {
  const [existing] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
    .limit(1)
  if (!existing) throw makeError(404, 'NOT_FOUND', 'Conta não encontrada.')

  // Desvincula transações antes de remover a conta (mantém o histórico)
  await db.transaction(async (tx) => {
    await tx.update(transactions).set({ accountId: null }).where(and(eq(transactions.accountId, id), eq(transactions.userId, userId)))
    // Recorrentes vinculadas à conta ficam sem conta (senão a exclusão falhava por chave estrangeira)
    await tx.update(recurringTransactions).set({ accountId: null }).where(and(eq(recurringTransactions.accountId, id), eq(recurringTransactions.userId, userId)))
    await tx.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
  })
}

/**
 * Conciliação: o usuário informa o saldo real da conta no banco. Se o app
 * mostrar outro valor, cria um lançamento de ajuste (kind 'ajuste', não entra
 * em relatórios de gastos/receitas) e guarda a data da conferência.
 */
export async function reconcileAccount(
  id: string,
  realBalance: number,
  userId: string,
  date: string = todayISO(),
): Promise<{ account: AccountWithBalance; adjustment: number }> {
  const all = await listAccounts(userId)
  const acc = all.find((a) => a.id === id)
  if (!acc) throw makeError(404, 'NOT_FOUND', 'Conta não encontrada.')
  if (acc.type === 'cartao') throw makeError(422, 'NOT_SUPPORTED', 'Para cartões, confira pela fatura.')
  const diff = acc.currentBalance - realBalance // positivo = app tem mais que o banco
  if (diff !== 0) {
    await db.insert(transactions).values({
      date,
      description: 'Ajuste de saldo (conferência)',
      amount: diff,
      kind: 'ajuste',
      categoryId: null,
      accountId: id,
      paymentMethod: 'outros',
      source: 'manual',
      referenceMonth: date.slice(0, 7),
      paid: true,
      paidAt: date,
      userId,
    })
  }
  await db.update(accounts).set({ reconciledAt: date, reconciledBalance: realBalance }).where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
  const updated = (await listAccounts(userId)).find((a) => a.id === id)!
  return { account: updated, adjustment: diff === 0 ? 0 : -diff }
}
