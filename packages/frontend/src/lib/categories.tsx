import type { Category, CategoryKind } from '@financeiro/shared'

export interface CategoryOption {
  id: string
  label: string        // "Casa › Luz" para subcategorias
  depth: 0 | 1
  category: Category
}

/**
 * Categorias em ordem de árvore: cada mãe seguida das suas subcategorias.
 * Com `kind`, mostra só as daquele tipo (despesa ou receita).
 */
export function orderCategories(categories: Category[] | undefined, kind?: CategoryKind, include?: string): CategoryOption[] {
  const list = (categories ?? []).filter((c) => !kind || (c.kind ?? 'despesa') === kind || c.id === include)
  const ids = new Set(list.map((c) => c.id))
  const byName = (a: Category, b: Category) => a.name.localeCompare(b.name, 'pt-BR')
  const tops = list.filter((c) => !c.parentId || !ids.has(c.parentId)).sort(byName)
  const out: CategoryOption[] = []
  for (const top of tops) {
    out.push({ id: top.id, label: top.name, depth: 0, category: top })
    for (const child of list.filter((c) => c.parentId === top.id).sort(byName)) {
      out.push({ id: child.id, label: `${top.name} › ${child.name}`, depth: 1, category: child })
    }
  }
  return out
}

/** <option>s de categoria em ordem de árvore (para usar dentro de um <select>). */
export function CategoryOptions({ categories, kind, include }: { categories: Category[] | undefined; kind?: CategoryKind; include?: string }) {
  return (
    <>
      {orderCategories(categories, kind, include).map((o) => (
        <option key={o.id} value={o.id}>{o.depth === 1 ? `\u00A0\u00A0↳ ${o.category.name}` : o.label}</option>
      ))}
    </>
  )
}
