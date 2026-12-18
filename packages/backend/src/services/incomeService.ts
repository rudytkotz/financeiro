/**
 * Renda mensal principal. Antes ficava numa tabela à parte (income), somada
 * por fora nas telas. Agora é uma recorrente de receita marcada como renda
 * principal: vira lançamento todo mês, entra no saldo da conta e todas as
 * telas leem uma fonte só (as receitas).
 */
import { eq, and, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { categories, recurringTransactions } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { createRecurring, updateRecurring } from './recurringService.js'

export type { ServiceError }

export interface MainIncome {
  id: string            // id da recorrente
  month: string
  amount: number        // centavos
  accountId: string | null
  dayOfMonth: number
  userId: string
}

async function findMainIncome(userId: string) {
  const [row] = await db
    .select()
    .from(recurringTransactions)
    .where(and(
      eq(recurringTransactions.userId, userId),
      eq(recurringTransactions.isMainIncome, true),
      eq(recurringTransactions.active, true),
    ))
    .limit(1)
  return row ?? null
}

/** Renda principal em vigor no mês (null se não houver). */
export async function getIncome(month: string, userId: string): Promise<MainIncome | null> {
  const row = await findMainIncome(userId)
  if (!row || row.startMonth > month || (row.endMonth && row.endMonth < month)) return null
  return { id: row.id, month, amount: row.amount, accountId: row.accountId, dayOfMonth: row.dayOfMonth, userId }
}

/** Categoria de receita "Salário" do usuário (cria se não existir). */
export async function ensureSalaryCategory(userId: string): Promise<string> {
  const [found] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.userId, userId), sql`lower(${categories.name}) = 'salário'`))
    .limit(1)
  if (found) return found.id
  const [created] = await db.insert(categories).values({ name: 'Salário', kind: 'receita', userId }).returning({ id: categories.id })
  return created.id
}

/**
 * Define a renda principal a partir de `month`: cria a recorrente de receita
 * ou atualiza o valor/conta dela (os lançamentos futuros ainda não recebidos
 * acompanham a mudança).
 */
export async function setIncome(
  month: string,
  amount: number,
  userId: string,
  accountId?: string | null,
  dayOfMonth?: number,
): Promise<MainIncome> {
  if (!Number.isInteger(amount) || amount < 1 || amount > 99_999_999_999) {
    throw makeError(422, 'VALIDATION_ERROR', 'O valor da renda deve ser entre R$ 0,01 e R$ 999.999.999,99.')
  }
  const existing = await findMainIncome(userId)
  if (existing) {
    const updated = await updateRecurring(existing.id, {
      amount,
      ...(accountId !== undefined ? { accountId } : {}),
      ...(dayOfMonth ? { dayOfMonth } : {}),
      ...(existing.startMonth > month ? { startMonth: month } : {}),
    }, userId)
    return { id: updated.id, month, amount: updated.amount, accountId: updated.accountId, dayOfMonth: updated.dayOfMonth, userId }
  }
  const categoryId = await ensureSalaryCategory(userId)
  const created = await createRecurring({
    description: 'Renda mensal',
    amount,
    kind: 'receita',
    categoryId,
    accountId: accountId ?? null,
    paymentMethod: 'pix',
    dayOfMonth: dayOfMonth ?? 5,
    startMonth: month,
  }, userId)
  await db.update(recurringTransactions).set({ isMainIncome: true }).where(eq(recurringTransactions.id, created.id))
  return { id: created.id, month, amount: created.amount, accountId: created.accountId, dayOfMonth: created.dayOfMonth, userId }
}
