/**
 * Dados financeiros de um usuário: apagar na ordem certa das chaves
 * estrangeiras, exportar tudo (backup) e restaurar um backup.
 */
import { eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import {
  transactions, categories, dependents, imports, income, accounts, investments,
  investmentTransactions, investmentDividends, portfolioSnapshots, allocationTargets,
  recurringTransactions, budgets, budgetCaps, goals, goalContributions, telegramLinks,
  categorizationRules, debts, importTemplates, priceAlerts, pluggyAccounts,
} from '../db/schema.js'
import { makeError } from '../lib/errors.js'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Apaga os dados financeiros de um usuário. Com keepSetup, mantém contas,
 * categorias, dependentes e configurações (apaga só lançamentos).
 */
export async function deleteUserData(tx: Tx, userId: string, opts: { keepSetup: boolean; keepTelegram?: boolean }): Promise<void> {
  await tx.delete(transactions).where(eq(transactions.userId, userId))
  await tx.delete(imports).where(eq(imports.userId, userId))
  await tx.delete(income).where(eq(income.userId, userId))
  if (opts.keepSetup) return
  await tx.delete(goalContributions).where(eq(goalContributions.userId, userId))
  await tx.delete(goals).where(eq(goals.userId, userId))
  await tx.delete(budgets).where(eq(budgets.userId, userId))
  await tx.delete(budgetCaps).where(eq(budgetCaps.userId, userId))
  await tx.delete(categorizationRules).where(eq(categorizationRules.userId, userId))
  await tx.delete(importTemplates).where(eq(importTemplates.userId, userId))
  await tx.delete(debts).where(eq(debts.userId, userId))
  await tx.delete(recurringTransactions).where(eq(recurringTransactions.userId, userId))
  await tx.delete(priceAlerts).where(eq(priceAlerts.userId, userId))
  await tx.delete(investmentDividends).where(eq(investmentDividends.userId, userId))
  await tx.delete(investmentTransactions).where(eq(investmentTransactions.userId, userId))
  await tx.delete(investments).where(eq(investments.userId, userId))
  await tx.delete(portfolioSnapshots).where(eq(portfolioSnapshots.userId, userId))
  await tx.delete(allocationTargets).where(eq(allocationTargets.userId, userId))
  if (!opts.keepTelegram) await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId))
  await tx.delete(pluggyAccounts).where(eq(pluggyAccounts.userId, userId))
  await tx.update(accounts).set({ parentAccountId: null }).where(eq(accounts.userId, userId))
  await tx.delete(accounts).where(eq(accounts.userId, userId))
  // Subcategorias primeiro (referência para a mãe)
  await tx.update(categories).set({ parentId: null }).where(eq(categories.userId, userId))
  await tx.delete(categories).where(eq(categories.userId, userId))
  await tx.delete(dependents).where(eq(dependents.userId, userId))
}

// Ordem de inserção na restauração (quem é referenciado vem antes)
const TABLES = {
  dependents,
  categories,
  accounts,
  imports,
  recurringTransactions,
  debts,
  investments,
  transactions,
  investmentTransactions,
  investmentDividends,
  portfolioSnapshots,
  allocationTargets,
  budgets,
  budgetCaps,
  goals,
  goalContributions,
  categorizationRules,
  importTemplates,
  priceAlerts,
} as const

type TableName = keyof typeof TABLES
export const BACKUP_VERSION = 1

export interface Backup {
  app: 'financeiro'
  version: number
  exportedAt: string
  userId: string
  username: string
  data: Record<TableName, Record<string, unknown>[]>
}

export async function exportUserData(userId: string, username: string): Promise<Backup> {
  const data = {} as Backup['data']
  for (const [name, table] of Object.entries(TABLES) as [TableName, (typeof TABLES)[TableName]][]) {
    // investmentTransactions/dividends têm userId; todas as tabelas acima têm
    data[name] = await db.select().from(table as never).where(eq((table as unknown as { userId: never }).userId, userId as never)) as Record<string, unknown>[]
  }
  return { app: 'financeiro', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), userId, username, data }
}

/** Datas que viraram texto no JSON voltam a ser Date para as colunas timestamp. */
function reviveRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && /At$/.test(k) ? new Date(v) : v
  }
  return out
}

/**
 * Restaura um backup no mesmo usuário: apaga os dados atuais e grava os do
 * arquivo, mantendo os identificadores (tudo numa transação: se algo falhar,
 * nada muda).
 */
export async function restoreUserData(userId: string, backup: Backup): Promise<Record<string, number>> {
  if (backup?.app !== 'financeiro' || typeof backup.data !== 'object') {
    throw makeError(422, 'INVALID_BACKUP', 'Este arquivo não é um backup do Financeiro.')
  }
  if (backup.version > BACKUP_VERSION) throw makeError(422, 'INVALID_BACKUP', 'Backup de uma versão mais nova do app.')
  if (backup.userId !== userId) {
    throw makeError(422, 'OTHER_USER', 'Este backup é de outro usuário. Só dá para restaurar na mesma conta que o gerou.')
  }
  const counts: Record<string, number> = {}
  await db.transaction(async (tx) => {
    await deleteUserData(tx, userId, { keepSetup: false, keepTelegram: true })
    for (const [name, table] of Object.entries(TABLES) as [TableName, (typeof TABLES)[TableName]][]) {
      const rows: Record<string, unknown>[] = (backup.data[name] ?? []).map((r) => ({ ...reviveRow(r), userId }))
      counts[name] = rows.length
      if (rows.length === 0) continue
      // Contas e categorias se referenciam: grava sem a referência e completa depois
      if (name === 'accounts' || name === 'categories') {
        const key = name === 'accounts' ? 'parentAccountId' : 'parentId'
        const refs = rows.filter((r) => r[key]).map((r) => ({ id: r.id as string, ref: r[key] as string }))
        for (let i = 0; i < rows.length; i += 500) {
          await tx.insert(table as never).values(rows.slice(i, i + 500).map((r) => ({ ...r, [key]: null })) as never)
        }
        for (const { id, ref } of refs) {
          await tx.update(table as never).set({ [key]: ref } as never).where(eq((table as unknown as { id: never }).id, id as never))
        }
        continue
      }
      for (let i = 0; i < rows.length; i += 500) {
        await tx.insert(table as never).values(rows.slice(i, i + 500) as never)
      }
    }
  })
  return counts
}

