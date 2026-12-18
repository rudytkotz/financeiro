import { eq, and, inArray, isNull, desc } from 'drizzle-orm'
import { db } from '../db/index.js'
import { categorizationRules, transactions } from '../db/schema.js'
import type { CategorizationRule } from '../db/schema.js'
import { makeError } from '../lib/errors.js'
import { normalizeText } from '../lib/text.js'
import { assertAccountOwnership, assertCategoryOwnership, assertDependentOwnership } from '../lib/ownership.js'

/**
 * Regras de categorização automática: "se a descrição contém X, então
 * categoria / dependente / conta". A comparação ignora maiúsculas e acentos.
 * Quando mais de uma regra casa, vale a de texto mais longo (mais específica).
 */

export interface RuleData {
  matchText: string
  categoryId?: string | null
  dependentId?: string | null
  accountId?: string | null
}

export interface RuleMatch {
  ruleId: string
  categoryId: string | null
  dependentId: string | null
  accountId: string | null
}

export { normalizeText }

/** Escolhe a regra que casa com a descrição (a de texto mais longo vence). */
export function matchRule(description: string, rules: Pick<CategorizationRule, 'id' | 'matchText' | 'categoryId' | 'dependentId' | 'accountId'>[]): RuleMatch | null {
  const desc = normalizeText(description)
  if (!desc) return null
  let best: (typeof rules)[number] | null = null
  let bestLen = 0
  for (const r of rules) {
    const needle = normalizeText(r.matchText)
    if (needle.length < 2) continue
    if (desc.includes(needle) && needle.length > bestLen) {
      best = r
      bestLen = needle.length
    }
  }
  if (!best) return null
  return { ruleId: best.id, categoryId: best.categoryId, dependentId: best.dependentId, accountId: best.accountId }
}

export async function listRules(userId: string): Promise<CategorizationRule[]> {
  return db
    .select()
    .from(categorizationRules)
    .where(eq(categorizationRules.userId, userId))
    .orderBy(desc(categorizationRules.createdAt))
}

/** Carrega as regras do usuário e devolve uma função que aplica a melhor regra. */
export async function loadRuleMatcher(userId: string): Promise<(description: string) => RuleMatch | null> {
  const rules = await listRules(userId)
  return (description: string) => (rules.length === 0 ? null : matchRule(description, rules))
}

async function assertRefs(data: Partial<RuleData>, userId: string): Promise<void> {
  await assertCategoryOwnership(data.categoryId, userId)
  await assertDependentOwnership(data.dependentId, userId)
  await assertAccountOwnership(data.accountId, userId)
}

export async function createRule(data: RuleData, userId: string): Promise<CategorizationRule> {
  const matchText = data.matchText.trim()
  if (normalizeText(matchText).length < 2) {
    throw makeError(422, 'VALIDATION_ERROR', 'O texto da regra deve ter pelo menos 2 caracteres.')
  }
  if (!data.categoryId && !data.dependentId && !data.accountId) {
    throw makeError(422, 'VALIDATION_ERROR', 'Escolha ao menos uma ação: categoria, dependente ou conta.')
  }
  await assertRefs(data, userId)

  // Mesmo texto = atualiza a regra existente em vez de duplicar
  const existing = (await listRules(userId)).find((r) => normalizeText(r.matchText) === normalizeText(matchText))
  if (existing) {
    const [updated] = await db
      .update(categorizationRules)
      .set({
        matchText,
        categoryId: data.categoryId ?? null,
        dependentId: data.dependentId ?? null,
        accountId: data.accountId ?? null,
      })
      .where(and(eq(categorizationRules.id, existing.id), eq(categorizationRules.userId, userId)))
      .returning()
    return updated
  }

  const [created] = await db
    .insert(categorizationRules)
    .values({
      matchText,
      categoryId: data.categoryId ?? null,
      dependentId: data.dependentId ?? null,
      accountId: data.accountId ?? null,
      userId,
    })
    .returning()
  return created
}

export async function updateRule(id: string, data: Partial<RuleData>, userId: string): Promise<CategorizationRule> {
  const [existing] = await db
    .select()
    .from(categorizationRules)
    .where(and(eq(categorizationRules.id, id), eq(categorizationRules.userId, userId)))
    .limit(1)
  if (!existing) throw makeError(404, 'NOT_FOUND', 'Regra não encontrada.')
  await assertRefs(data, userId)

  const next = {
    matchText: data.matchText !== undefined ? data.matchText.trim() : existing.matchText,
    categoryId: data.categoryId !== undefined ? data.categoryId : existing.categoryId,
    dependentId: data.dependentId !== undefined ? data.dependentId : existing.dependentId,
    accountId: data.accountId !== undefined ? data.accountId : existing.accountId,
  }
  if (normalizeText(next.matchText).length < 2) {
    throw makeError(422, 'VALIDATION_ERROR', 'O texto da regra deve ter pelo menos 2 caracteres.')
  }
  if (!next.categoryId && !next.dependentId && !next.accountId) {
    throw makeError(422, 'VALIDATION_ERROR', 'Escolha ao menos uma ação: categoria, dependente ou conta.')
  }

  const [updated] = await db
    .update(categorizationRules)
    .set(next)
    .where(and(eq(categorizationRules.id, id), eq(categorizationRules.userId, userId)))
    .returning()
  return updated
}

export async function deleteRule(id: string, userId: string): Promise<void> {
  const deleted = await db
    .delete(categorizationRules)
    .where(and(eq(categorizationRules.id, id), eq(categorizationRules.userId, userId)))
    .returning({ id: categorizationRules.id })
  if (deleted.length === 0) throw makeError(404, 'NOT_FOUND', 'Regra não encontrada.')
}

/**
 * Aplica as regras aos lançamentos já existentes (fora da lixeira, só
 * despesas e receitas). Com `onlyUncategorized` (padrão), só preenche o que
 * está vazio: categoria, dependente e conta já definidos não mudam.
 * Retorna quantos lançamentos foram alterados.
 */
export async function applyRulesToExisting(userId: string, onlyUncategorized = true): Promise<number> {
  const rules = await listRules(userId)
  if (rules.length === 0) return 0

  const rows = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      categoryId: transactions.categoryId,
      dependentId: transactions.dependentId,
      accountId: transactions.accountId,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        inArray(transactions.kind, ['despesa', 'receita']),
      ),
    )

  // Agrupa as alterações iguais para fazer poucos UPDATEs
  const groups = new Map<string, { set: Record<string, string>; ids: string[] }>()
  for (const t of rows) {
    const m = matchRule(t.description, rules)
    if (!m) continue
    const set: Record<string, string> = {}
    if (m.categoryId && m.categoryId !== t.categoryId && (!onlyUncategorized || !t.categoryId)) set.categoryId = m.categoryId
    if (m.dependentId && m.dependentId !== t.dependentId && (!onlyUncategorized || !t.dependentId)) set.dependentId = m.dependentId
    if (m.accountId && m.accountId !== t.accountId && (!onlyUncategorized || !t.accountId)) set.accountId = m.accountId
    if (Object.keys(set).length === 0) continue
    const key = JSON.stringify(set)
    const g = groups.get(key) ?? { set, ids: [] }
    g.ids.push(t.id)
    groups.set(key, g)
  }

  let changed = 0
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += 500) {
      const chunk = g.ids.slice(i, i + 500)
      await db
        .update(transactions)
        .set({ ...g.set, updatedAt: new Date() })
        .where(and(eq(transactions.userId, userId), inArray(transactions.id, chunk)))
      changed += chunk.length
    }
  }
  return changed
}
