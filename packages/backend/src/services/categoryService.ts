import { eq, sql, and, asc, count } from 'drizzle-orm'
import { db } from '../db/index.js'
import { categories, transactions, recurringTransactions } from '../db/schema.js'
import type { Category } from '../db/schema.js'
import { makeError, type ServiceError } from '../lib/errors.js'

export type { ServiceError }

// ---------------------------------------------------------------------------
// Default category names seeded for every new user
// ---------------------------------------------------------------------------
const DEFAULT_CATEGORIES: Array<{ name: string; color: string; kind?: 'despesa' | 'receita' }> = [
  { name: 'Alimentação',           color: '#f97316' },
  { name: 'Assinaturas e serviços', color: '#6366f1' },
  { name: 'Bares e restaurantes',  color: '#f43f5e' },
  { name: 'Casa',                  color: '#14b8a6' },
  { name: 'Compras',               color: '#a855f7' },
  { name: 'Cuidados pessoais',     color: '#ec4899' },
  { name: 'Dívidas e empréstimos', color: '#ef4444' },
  { name: 'Educação',              color: '#8b5cf6' },
  { name: 'Lazer e hobbies',       color: '#0ea5e9' },
  { name: 'Mercado',               color: '#22c55e' },
  { name: 'Outros',                color: '#6b7280' },
  { name: 'Pets',                  color: '#84cc16' },
  { name: 'Presentes',             color: '#f59e0b' },
  { name: 'Roupas',                color: '#e879f9' },
  { name: 'Saúde',                 color: '#10b981' },
  { name: 'Trabalho',              color: '#3b82f6' },
  { name: 'Transporte',            color: '#64748b' },
  { name: 'Viagem',                color: '#eab308' },
  // Receitas
  { name: 'Salário',               color: '#16a34a', kind: 'receita' },
  { name: 'Rendimentos',           color: '#0d9488', kind: 'receita' },
  { name: 'Freelance',             color: '#2563eb', kind: 'receita' },
  { name: 'Outras receitas',       color: '#65a30d', kind: 'receita' },
]

// Set of canonical default names for sync comparison (lowercase)
const DEFAULT_NAMES_SET = new Set(DEFAULT_CATEGORIES.map((c) => c.name.toLowerCase()))

/**
 * Inserts the full default category list for a user.
 */
async function seedCategoriesForUser(userId: string): Promise<void> {
  await db.insert(categories).values(
    DEFAULT_CATEGORIES.map(({ name, color, kind }) => ({ name, color, kind: kind ?? 'despesa', isDefault: true, userId }))
  )
}

/**
 * Syncs default categories for existing users:
 * - Deletes default categories that are no longer in the canonical list AND have no transactions
 * - Inserts any canonical defaults that are missing
 */
async function syncDefaultCategories(userId: string, existing: Category[]): Promise<void> {
  const existingDefaults = existing.filter((c) => c.isDefault)

  // 1. Remove obsolete defaults (not in current list) that have no transactions
  const obsolete = existingDefaults.filter((c) => !DEFAULT_NAMES_SET.has(c.name.toLowerCase()))
  for (const cat of obsolete) {
    const [{ total }] = await db
      .select({ total: count() })
      .from(transactions)
      .where(eq(transactions.categoryId, cat.id))
    if (total === 0) {
      await db.delete(categories).where(eq(categories.id, cat.id))
    }
  }

  // 2. Insert missing defaults
  const existingNames = new Set(existing.map((c) => c.name.toLowerCase()))
  const missing = DEFAULT_CATEGORIES.filter((c) => !existingNames.has(c.name.toLowerCase()))
  if (missing.length > 0) {
    await db.insert(categories).values(
      missing.map(({ name, color, kind }) => ({ name, color, kind: kind ?? 'despesa', isDefault: true, userId }))
    )
  }
}

// ---------------------------------------------------------------------------
// Public service functions
// ---------------------------------------------------------------------------

/**
 * Lists all categories for a user.
 * - First access: seeds the full default list.
 * - Subsequent accesses: syncs defaults only when needed (missing or obsolete entries detected).
 */
export async function listCategories(userId: string): Promise<Category[]> {
  const existing = await db
    .select()
    .from(categories)
    .where(eq(categories.userId, userId))
    .orderBy(asc(categories.name))

  if (existing.length === 0) {
    await seedCategoriesForUser(userId)
    return db.select().from(categories).where(eq(categories.userId, userId)).orderBy(asc(categories.name))
  }

  // Sync only if needed: detect missing or obsolete default entries
  const existingDefaultNames = new Set(existing.filter(c => c.isDefault).map(c => c.name.toLowerCase()))
  const missingDefaults = DEFAULT_CATEGORIES.filter(c => !existingDefaultNames.has(c.name.toLowerCase()))
  const obsoleteDefaults = existing.filter(c => c.isDefault && !DEFAULT_NAMES_SET.has(c.name.toLowerCase()))

  if (missingDefaults.length > 0 || obsoleteDefaults.length > 0) {
    await syncDefaultCategories(userId, existing)
    return db.select().from(categories).where(eq(categories.userId, userId)).orderBy(asc(categories.name))
  }

  return existing
}

export interface CategoryOptions {
  kind?: 'despesa' | 'receita'
  parentId?: string | null
}

/**
 * Valida a categoria mãe: precisa ser do usuário, de primeiro nível (só há um
 * nível de subcategoria) e não pode ser a própria categoria. Devolve o tipo
 * dela, que a subcategoria herda.
 */
async function validateParent(parentId: string, userId: string, selfId?: string): Promise<'despesa' | 'receita'> {
  if (selfId && parentId === selfId) throw makeError(422, 'VALIDATION_ERROR', 'Uma categoria não pode ser subcategoria dela mesma.')
  const [parent] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, parentId), eq(categories.userId, userId)))
    .limit(1)
  if (!parent) throw makeError(404, 'NOT_FOUND', 'Categoria mãe não encontrada.')
  if (parent.parentId) throw makeError(422, 'VALIDATION_ERROR', 'A categoria mãe já é uma subcategoria. Só existe um nível.')
  if (selfId) {
    const [child] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.parentId, selfId), eq(categories.userId, userId)))
      .limit(1)
    if (child) throw makeError(422, 'VALIDATION_ERROR', 'Esta categoria tem subcategorias e não pode virar subcategoria.')
  }
  return parent.kind === 'receita' ? 'receita' : 'despesa'
}

export async function createCategory(name: string, userId: string, color?: string | null, opts: CategoryOptions = {}): Promise<Category> {
  const trimmed = name?.trim() ?? ''
  if (!trimmed) throw makeError(422, 'VALIDATION_ERROR', 'O nome da categoria é obrigatório.')
  if (trimmed.length > 50) throw makeError(422, 'VALIDATION_ERROR', 'O nome da categoria deve ter no máximo 50 caracteres.')
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw makeError(422, 'VALIDATION_ERROR', 'Cor inválida. Use formato hex (#rrggbb).')

  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(
      sql`lower(${categories.name}) = lower(${trimmed})`,
      eq(categories.userId, userId)
    ))
    .limit(1)

  if (duplicate) throw makeError(409, 'DUPLICATE_NAME', `Já existe uma categoria com o nome "${trimmed}".`)

  const [created] = await db
    .insert(categories)
    .values({
      name: trimmed,
      color: color ?? null,
      isDefault: false,
      kind: opts.parentId ? await validateParent(opts.parentId, userId) : (opts.kind ?? 'despesa'),
      parentId: opts.parentId ?? null,
      userId,
    })
    .returning()

  return created
}

export async function renameCategory(id: string, name: string, userId: string, color?: string | null, opts: CategoryOptions = {}): Promise<Category> {
  const trimmed = name?.trim() ?? ''
  if (!trimmed) throw makeError(422, 'VALIDATION_ERROR', 'O nome da categoria é obrigatório.')
  if (trimmed.length > 50) throw makeError(422, 'VALIDATION_ERROR', 'O nome da categoria deve ter no máximo 50 caracteres.')
  if (color !== undefined && color !== null && !/^#[0-9a-fA-F]{6}$/.test(color)) {
    throw makeError(422, 'VALIDATION_ERROR', 'Cor inválida. Use formato hex (#rrggbb).')
  }

  // Must belong to user
  const [category] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.userId, userId)))
    .limit(1)

  if (!category) throw makeError(404, 'NOT_FOUND', 'Categoria não encontrada.')

  // Check duplicate name (excluding itself)
  const [duplicate] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(
      sql`lower(${categories.name}) = lower(${trimmed})`,
      eq(categories.userId, userId),
      sql`${categories.id} != ${id}`
    ))
    .limit(1)

  if (duplicate) throw makeError(409, 'DUPLICATE_NAME', `Já existe uma categoria com o nome "${trimmed}".`)

  const updateValues: Record<string, unknown> = { name: trimmed }
  if (color !== undefined) updateValues.color = color
  if (opts.parentId !== undefined) {
    updateValues.parentId = opts.parentId
    if (opts.parentId) updateValues.kind = await validateParent(opts.parentId, userId, id)
  }
  if (opts.kind && !updateValues.kind) {
    updateValues.kind = opts.kind
    // Subcategorias acompanham o tipo da mãe
    await db.update(categories).set({ kind: opts.kind }).where(and(eq(categories.parentId, id), eq(categories.userId, userId)))
  }

  const [updated] = await db
    .update(categories)
    .set(updateValues)
    .where(and(eq(categories.id, id), eq(categories.userId, userId)))
    .returning()

  return updated
}

export async function deleteCategory(id: string, userId: string): Promise<void> {
  // Must belong to user
  const [category] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.userId, userId)))
    .limit(1)

  if (!category) throw makeError(404, 'NOT_FOUND', 'Categoria não encontrada.')

  const [{ total }] = await db
    .select({ total: count() })
    .from(transactions)
    .where(and(eq(transactions.categoryId, id), eq(transactions.userId, userId)))

  if (total > 0) throw makeError(409, 'HAS_TRANSACTIONS', 'Não é possível excluir uma categoria com transações vinculadas.')

  // Recorrentes que usavam a categoria ficam sem categoria (senão a exclusão
  // falhava por chave estrangeira). Orçamentos da categoria saem em cascata.
  await db
    .update(recurringTransactions)
    .set({ categoryId: null })
    .where(and(eq(recurringTransactions.categoryId, id), eq(recurringTransactions.userId, userId)))

  await db.delete(categories).where(and(eq(categories.id, id), eq(categories.userId, userId)))
}
