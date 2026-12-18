import { eq, desc, sql, and, inArray } from 'drizzle-orm'
import { db } from '../db/index.js'
import { imports, transactions, dependents } from '../db/schema.js'
import type { Import } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'
import { loadRuleMatcher } from './ruleService.js'

export type { ServiceError }

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ImportTransaction {
  date: string // YYYY-MM-DD
  description: string
  amount: number // centavos, positivo
  categoryId?: string | null
  dependentId?: string | null
  accountId?: string | null
  portador?: string | null
  installmentCurrent?: number | null
  installmentTotal?: number | null
  // Compra parcelada a que a parcela pertence (ver lib/purchase.ts)
  purchaseId?: string | null
}

// ---------------------------------------------------------------------------
// ImportService
// ---------------------------------------------------------------------------

/**
 * Resolve portador names to dependent IDs.
 * Se não existe, cria automaticamente.
 * Usa UMA query para buscar todos de uma vez em vez de N queries.
 */
export async function resolvePortadorToDependents(
  portadorNames: string[],
  userId?: string
): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (portadorNames.length === 0) return result

  // Deduplicate (case-insensitive)
  const uniqueNames = [...new Set(portadorNames.map((n) => n.trim()).filter(Boolean))]

  // Buscar todos de uma vez usando OR encadeado (safe para poucos portadores, tipicamente 1-5)
  const existing = await db
    .select({ id: dependents.id, name: dependents.name })
    .from(dependents)
    .where(
      userId
        ? and(
            sql`lower(${dependents.name}) IN (${sql.join(uniqueNames.map(n => sql`lower(${n})`), sql`, `)})`,
            eq(dependents.userId, userId)
          )
        : and(
            sql`lower(${dependents.name}) IN (${sql.join(uniqueNames.map(n => sql`lower(${n})`), sql`, `)})`,
            sql`${dependents.userId} IS NULL`
          )
    )

  // Mapear os encontrados
  for (const dep of existing) {
    result.set(dep.name.toLowerCase(), dep.id)
  }

  // Criar apenas os que não existem (normalmente poucos ou nenhum)
  const toCreate = uniqueNames.filter(n => !result.has(n.toLowerCase()))
  for (const name of toCreate) {
    const [created] = await db
      .insert(dependents)
      .values({ name, userId: userId ?? null })
      .returning()
    result.set(name.toLowerCase(), created.id)
  }

  return result
}

/**
 * Determina o mês de referência de um conjunto de transações como o mês
 * da data mais antiga (YYYY-MM).
 */
export function calculateReferenceMonth(transactionList: Pick<ImportTransaction, 'date'>[]): string {
  if (transactionList.length === 0) {
    throw makeError(422, 'VALIDATION_ERROR', 'Nenhuma transação fornecida para calcular o mês de referência.')
  }

  let oldest = transactionList[0].date
  for (let i = 1; i < transactionList.length; i++) {
    if (transactionList[i].date < oldest) {
      oldest = transactionList[i].date
    }
  }

  // oldest is YYYY-MM-DD, extract YYYY-MM
  return oldest.substring(0, 7)
}

/**
 * Verifica se já existe um registro na tabela `imports` com o mês de referência
 * informado. Retorna `true` se duplicado, `false` caso contrário.
 */
export async function checkDuplicate(referenceMonth: string, userId?: string): Promise<boolean> {
  const conditions = [eq(imports.referenceMonth, referenceMonth)]
  if (userId) conditions.push(eq(imports.userId, userId))

  const [existing] = await db
    .select({ id: imports.id })
    .from(imports)
    .where(conditions.length > 1 ? sql`${imports.referenceMonth} = ${referenceMonth} AND ${imports.userId} = ${userId}` : eq(imports.referenceMonth, referenceMonth))
    .limit(1)

  return !!existing
}

/**
 * Persiste uma importação com suas transações dentro de uma transação SQL.
 *
 * - Usa o reference_month fornecido ou calcula a partir das transações
 * - Insere registro em `imports` com importedAt = now e transactionCount
 * - Insere todas as transações em batch com source = 'csv' e importId vinculado
 *
 * Retorna o registro de importação criado.
 */
export async function saveImport(transactionList: ImportTransaction[], explicitReferenceMonth?: string, userId?: string): Promise<Import> {
  if (transactionList.length === 0) {
    throw makeError(422, 'VALIDATION_ERROR', 'Nenhuma transação fornecida para importação.')
  }

  const referenceMonth = explicitReferenceMonth || calculateReferenceMonth(transactionList)

  const result = await db.transaction(async (tx) => {
    // Inserir registro de importação
    const [importRecord] = await tx
      .insert(imports)
      .values({
        referenceMonth,
        importedAt: new Date(),
        transactionCount: transactionList.length,
        userId: userId ?? null,
      })
      .returning()

    // Inserir transações em batch
    await tx.insert(transactions).values(
      transactionList.map((t) => ({
        date: t.date,
        description: t.description,
        amount: t.amount,
        categoryId: t.categoryId ?? null, // auto-categorização ou definido depois
        dependentId: t.dependentId ?? null,
        accountId: t.accountId ?? null,
        portador: t.portador ?? null,
        installmentCurrent: t.installmentCurrent ?? null,
        installmentTotal: t.installmentTotal ?? null,
        purchaseId: t.purchaseId ?? null,
        source: 'csv' as const,
        importId: importRecord.id,
        referenceMonth,
        userId: userId ?? null,
      }))
    )

    return importRecord
  })

  return result
}

/**
 * Sobrescreve uma importação existente para um determinado mês de referência.
 *
 * - Deleta as transações vinculadas à importação anterior
 * - Deleta o registro de importação anterior
 * - Executa saveImport com os novos dados
 *
 * Tudo dentro de uma transação SQL.
 */
export async function overwriteImport(
  referenceMonth: string,
  transactionList: ImportTransaction[],
  userId?: string
): Promise<Import> {
  if (transactionList.length === 0) {
    throw makeError(422, 'VALIDATION_ERROR', 'Nenhuma transação fornecida para importação.')
  }

  const result = await db.transaction(async (tx) => {
    // Encontrar importação anterior filtrando por userId
    const [existingImport] = await tx
      .select({ id: imports.id })
      .from(imports)
      .where(
        userId
          ? and(eq(imports.referenceMonth, referenceMonth), eq(imports.userId, userId))
          : eq(imports.referenceMonth, referenceMonth)
      )
      .limit(1)

    // Categorização prévia, para reaplicar nos novos lançamentos:
    //  - por compra (purchaseId) para parcelas, assim o dependente/categoria de
    //    uma compra não "vaza" para outra com a mesma descrição;
    //  - por descrição (lowercase) para lançamentos à vista.
    type CategorizationEntry = { categoryId: string | null; dependentId: string | null }
    const byPurchase = new Map<string, CategorizationEntry>()
    const byDescription = new Map<string, CategorizationEntry>()

    if (existingImport) {
      // Buscar transações antigas que possuem categoryId ou dependentId preenchido
      const oldTransactions = await tx
        .select({
          description: transactions.description,
          purchaseId: transactions.purchaseId,
          categoryId: transactions.categoryId,
          dependentId: transactions.dependentId,
        })
        .from(transactions)
        .where(
          sql`${transactions.importId} = ${existingImport.id}
            AND (${transactions.categoryId} IS NOT NULL OR ${transactions.dependentId} IS NOT NULL)`
        )

      for (const t of oldTransactions) {
        const entry = { categoryId: t.categoryId, dependentId: t.dependentId }
        if (t.purchaseId) {
          if (!byPurchase.has(t.purchaseId)) byPurchase.set(t.purchaseId, entry)
        } else {
          const key = t.description.toLowerCase()
          if (!byDescription.has(key)) byDescription.set(key, entry)
        }
      }

      // Compras parceladas da importação anterior
      const oldPurchases = await tx
        .selectDistinct({ purchaseId: transactions.purchaseId })
        .from(transactions)
        .where(and(eq(transactions.importId, existingImport.id), sql`${transactions.purchaseId} IS NOT NULL`))

      // Deletar transações vinculadas à importação anterior
      await tx
        .delete(transactions)
        .where(eq(transactions.importId, existingImport.id))

      // Parcelas de outros meses (geradas na importação, sem importId) de compras
      // que NÃO estão mais na nova importação: removê-las. As que continuam são
      // mantidas (com dependente/categoria já ajustados) e não são duplicadas,
      // pois a nova importação filtra parcelas já existentes pelo purchaseId.
      // Só apaga lançamentos importados (source 'csv') — nunca os manuais.
      const newPurchaseIds = new Set(transactionList.map((t) => t.purchaseId).filter(Boolean))
      const removedPurchaseIds = oldPurchases
        .map((p) => p.purchaseId!)
        .filter((id) => !newPurchaseIds.has(id))

      if (removedPurchaseIds.length > 0) {
        await tx
          .delete(transactions)
          .where(
            and(
              sql`${transactions.importId} IS NULL`,
              eq(transactions.source, 'csv'),
              inArray(transactions.purchaseId, removedPurchaseIds),
              userId ? eq(transactions.userId, userId) : sql`1=0`
            )
          )
      }

      // Deletar o registro de importação anterior
      await tx.delete(imports).where(eq(imports.id, existingImport.id))
    }

    // Inserir novo registro de importação
    const [importRecord] = await tx
      .insert(imports)
      .values({
        referenceMonth,
        importedAt: new Date(),
        transactionCount: transactionList.length,
        userId: userId ?? null,
      })
      .returning()

    // Inserir novas transações em batch
    const insertedTransactions = await tx.insert(transactions).values(
      transactionList.map((t) => ({
        date: t.date,
        description: t.description,
        amount: t.amount,
        categoryId: null as string | null,
        dependentId: t.dependentId ?? null,
        accountId: t.accountId ?? null,
        portador: t.portador ?? null,
        installmentCurrent: t.installmentCurrent ?? null,
        installmentTotal: t.installmentTotal ?? null,
        purchaseId: t.purchaseId ?? null,
        source: 'csv' as const,
        importId: importRecord.id,
        referenceMonth,
        userId: userId ?? null,
      }))
    ).returning()

    // Reaplicar categorizações em batch: um único UPDATE por categoria única
    // em vez de N updates individuais
    if (byPurchase.size > 0 || byDescription.size > 0) {
      // Agrupar transações inseridas por chave de categorização
      type BatchUpdate = { ids: string[]; categoryId: string | null; dependentId: string | null }
      const batchMap = new Map<string, BatchUpdate>()

      for (const inserted of insertedTransactions) {
        const entry = inserted.purchaseId
          ? byPurchase.get(inserted.purchaseId)
          : byDescription.get(inserted.description.toLowerCase())
        if (entry && (entry.categoryId || entry.dependentId)) {
          const key = `${entry.categoryId ?? ''}|${entry.dependentId ?? ''}`
          if (!batchMap.has(key)) {
            batchMap.set(key, { ids: [], categoryId: entry.categoryId, dependentId: entry.dependentId })
          }
          batchMap.get(key)!.ids.push(inserted.id)
        }
      }

      // Um UPDATE por grupo de categorização única
      for (const { ids, categoryId, dependentId } of batchMap.values()) {
        const reapply: Record<string, unknown> = { updatedAt: new Date() }
        if (categoryId) reapply.categoryId = categoryId
        if (dependentId) reapply.dependentId = dependentId
        await tx
          .update(transactions)
          .set(reapply)
          .where(inArray(transactions.id, ids))
      }
    }

    return importRecord
  })

  return result
}


/**
 * Retorna a lista de importações do usuário, ordenadas pela data de
 * importação mais recente primeiro.
 */
export async function listImports(userId?: string): Promise<Import[]> {
  return db
    .select()
    .from(imports)
    .where(userId ? eq(imports.userId, userId) : undefined)
    .orderBy(desc(imports.importedAt))
}

/**
 * Insere transações avulsas (sem importId) diretamente no banco.
 * Usado para parcelas expandidas que pertencem a outros meses.
 * Antes de inserir, verifica duplicatas por (date, description, amount, installmentCurrent, installmentTotal).
 */
export async function insertStandaloneTransactions(transactionList: ImportTransaction[], userId?: string): Promise<void> {
  if (transactionList.length === 0) return

  const toInsert = await filterDuplicateInstallments(transactionList, userId)
  if (toInsert.length === 0) return

  await db.insert(transactions).values(
    toInsert.map((t) => ({
      date: t.date,
      description: t.description,
      amount: t.amount,
      categoryId: t.categoryId ?? null, // mesma categoria da parcela importada
      dependentId: t.dependentId ?? null,
      accountId: t.accountId ?? null,
      portador: t.portador ?? null,
      installmentCurrent: t.installmentCurrent ?? null,
      installmentTotal: t.installmentTotal ?? null,
      purchaseId: t.purchaseId ?? null,
      source: 'csv' as const,
      importId: null,
      referenceMonth: t.date.substring(0, 7), // derive month from date (YYYY-MM-01)
      userId: userId ?? null,
    }))
  )
}

/**
 * Remove da lista as parcelas que já existem no banco: mesma compra
 * (purchaseId) e mesmo número de parcela, para o mesmo usuário.
 *
 * Antes a comparação era por data, mas as parcelas geradas para outros meses
 * ficam com data no dia 1 enquanto a fatura seguinte traz a data original da
 * compra — a mesma parcela entrava duas vezes.
 *
 * `ignoreImportsOfMonth`: ao sobrescrever a importação de um mês, as parcelas
 * dessa importação (que serão apagadas) não contam como existentes.
 *
 * Itens sem purchaseId (à vista) nunca são filtrados aqui.
 */
export async function filterDuplicateInstallments(
  transactionList: ImportTransaction[],
  userId?: string,
  options: { ignoreImportsOfMonth?: string } = {},
): Promise<ImportTransaction[]> {
  const installmented = transactionList.filter(t => t.purchaseId && t.installmentCurrent)
  if (installmented.length === 0) return transactionList
  if (!userId) return transactionList

  const purchaseIds = [...new Set(installmented.map(t => t.purchaseId!))]

  const conditions = [
    eq(transactions.userId, userId),
    inArray(transactions.purchaseId, purchaseIds),
  ]
  if (options.ignoreImportsOfMonth) {
    conditions.push(sql`(${transactions.importId} IS NULL OR ${transactions.importId} NOT IN (
      SELECT ${imports.id} FROM ${imports}
      WHERE ${imports.referenceMonth} = ${options.ignoreImportsOfMonth} AND ${imports.userId} = ${userId}
    ))`)
  }

  const existingRows = await db
    .select({
      purchaseId: transactions.purchaseId,
      installmentCurrent: transactions.installmentCurrent,
    })
    .from(transactions)
    .where(and(...conditions))

  const existingSet = new Set(existingRows.map(r => `${r.purchaseId}|${r.installmentCurrent}`))

  return transactionList.filter(t =>
    !(t.purchaseId && t.installmentCurrent && existingSet.has(`${t.purchaseId}|${t.installmentCurrent}`))
  )
}

function buildTransactionSignature(t: Pick<ImportTransaction, 'date' | 'description' | 'amount' | 'dependentId' | 'accountId' | 'installmentCurrent' | 'installmentTotal'>): string {
  return [
    t.date,
    t.description.trim(),
    String(t.amount),
    t.dependentId ?? '',
    t.accountId ?? '',
    t.installmentCurrent ?? '',
    t.installmentTotal ?? '',
  ].join('|')
}

/**
 * Filtra transações que já existem para o mesmo usuário e mês de referência,
 * preservando apenas itens novos para importação incremental.
 */
export async function filterExistingTransactions(
  transactionList: ImportTransaction[],
  referenceMonth: string,
  userId?: string,
  existingRows?: Array<Pick<ImportTransaction, 'date' | 'description' | 'amount' | 'dependentId' | 'accountId' | 'installmentCurrent' | 'installmentTotal'>>
): Promise<ImportTransaction[]> {
  if (transactionList.length === 0) return transactionList

  const rows = existingRows ?? await db
    .select({
      date: transactions.date,
      description: transactions.description,
      amount: transactions.amount,
      dependentId: transactions.dependentId,
      accountId: transactions.accountId,
      installmentCurrent: transactions.installmentCurrent,
      installmentTotal: transactions.installmentTotal,
    })
    .from(transactions)
    .where(
      userId
        ? and(eq(transactions.referenceMonth, referenceMonth), eq(transactions.userId, userId))
        : eq(transactions.referenceMonth, referenceMonth)
    )

  const existingSet = new Set(rows.map(r => buildTransactionSignature(r)))

  return transactionList.filter((t) => !existingSet.has(buildTransactionSignature(t)))
}

/**
 * Sugere categorias para um conjunto de descrições com base no histórico do
 * usuário: para cada descrição, procura a categoria mais usada em transações
 * passadas com descrição igual (case-insensitive). Usado na importação para
 * pré-preencher a categoria e reduzir trabalho manual.
 *
 * Retorna um mapa (lowercase description) -> categoryId.
 */
export async function suggestCategories(descriptions: string[], userId: string): Promise<Record<string, string>> {
  const unique = [...new Set(descriptions.map((d) => d.trim().toLowerCase()).filter(Boolean))]
  if (unique.length === 0) return {}

  // Regras do usuário têm prioridade sobre o histórico
  const matcher = await loadRuleMatcher(userId)

  // Busca, por descrição (lower), a categoria mais frequente já usada pelo usuário
  const rows = await db
    .select({
      description: sql<string>`lower(${transactions.description})`,
      categoryId: transactions.categoryId,
      count: sql<string>`COUNT(*)`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        sql`${transactions.categoryId} IS NOT NULL`,
        sql`${transactions.deletedAt} IS NULL`,
        inArray(sql`lower(${transactions.description})`, unique),
      ),
    )
    .groupBy(sql`lower(${transactions.description})`, transactions.categoryId)

  // Escolhe a categoria com maior contagem por descrição
  const best = new Map<string, { categoryId: string; count: number }>()
  for (const r of rows) {
    if (!r.categoryId) continue
    const cur = best.get(r.description)
    const count = Number(r.count)
    if (!cur || count > cur.count) best.set(r.description, { categoryId: r.categoryId, count })
  }

  const result: Record<string, string> = {}
  for (const [desc, v] of best) result[desc] = v.categoryId
  for (const desc of unique) {
    const rule = matcher(desc)
    if (rule?.categoryId) result[desc] = rule.categoryId
  }
  return result
}
