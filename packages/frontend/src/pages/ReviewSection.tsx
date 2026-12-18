import { useMemo, useState } from 'react'
import type { Transaction } from '@financeiro/shared'
import { CheckCheck, Inbox, MessageCircle, Landmark, Sparkles, Upload } from 'lucide-react'
import { useReview, useReviewBatch, useCreateRule, useApplyRules } from '@/hooks/useBills'
import { useCategories } from '@/hooks/useCategories'
import { useDependents } from '@/hooks/useDependents'
import { useAccounts } from '@/hooks/useAccounts'
import { suggestRuleText } from '@/lib/rules'
import { toast } from '@/lib/toast'
import { cn, outflowAmount } from '@/lib/utils'
import { CategoryOptions } from '@/lib/categories'

function formatCurrency(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const selectCls = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-primary'

/**
 * Caixa "Para revisar": lançamentos sem categoria ou que vieram do Telegram e
 * ainda não foram conferidos. Revisa um a um ou em lote e cria regras para
 * que os próximos já venham certos.
 */
export default function ReviewSection() {
  const { data, isLoading } = useReview()
  const { data: categories } = useCategories()
  const { data: dependents } = useDependents()
  const { data: accounts } = useAccounts()
  const review = useReviewBatch()
  const createRule = useCreateRule()
  const applyRules = useApplyRules()

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkCategory, setBulkCategory] = useState('')
  const [ruleFor, setRuleFor] = useState<{ t: Transaction; text: string; categoryId: string } | null>(null)

  const list = useMemo(() => data?.transactions ?? [], [data])
  const allSelected = list.length > 0 && list.every((t) => selected.has(t.id))
  const accName = (id: string | null) => (id ? accounts?.find((a) => a.id === id)?.name : null)

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function setCategory(t: Transaction, categoryId: string) {
    if (!categoryId) return
    await review.mutateAsync({ ids: [t.id], categoryId })
    // Oferece criar uma regra para os próximos
    setRuleFor({ t, text: suggestRuleText(t.description), categoryId })
  }

  async function bulkApply() {
    const ids = [...selected]
    if (ids.length === 0) return
    await review.mutateAsync(bulkCategory ? { ids, categoryId: bulkCategory } : { ids })
    setSelected(new Set())
    setBulkCategory('')
  }

  async function saveRule() {
    if (!ruleFor) return
    await createRule.mutateAsync({ matchText: ruleFor.text.trim(), categoryId: ruleFor.categoryId })
    const { updated } = await applyRules.mutateAsync({ onlyUncategorized: true })
    if (updated > 0) toast.success(`Regra aplicada a mais ${updated} lançamento${updated === 1 ? '' : 's'}`)
    setRuleFor(null)
  }

  if (isLoading) {
    return <div className="flex justify-center py-16"><div className="h-7 w-7 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900 md:text-2xl">Para revisar</h1>
        <p className="mt-0.5 text-xs text-gray-400">
          Lançamentos sem categoria ou vindos do Telegram. {data && data.count > list.length ? `Mostrando ${list.length} de ${data.count}.` : ''}
        </p>
      </div>

      {ruleFor && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-800">
          <Sparkles className="h-4 w-4 flex-shrink-0" />
          <span>Sempre que a descrição tiver</span>
          <input value={ruleFor.text} onChange={(e) => setRuleFor({ ...ruleFor, text: e.target.value })}
            aria-label="Texto da regra" className="w-40 rounded-lg border border-violet-200 bg-white px-2 py-1 text-sm" />
          <span>usar <strong>{categories?.find((c) => c.id === ruleFor.categoryId)?.name}</strong>?</span>
          <div className="ml-auto flex gap-2">
            <button onClick={() => setRuleFor(null)} className="rounded-lg px-3 py-1.5 text-xs text-violet-700 hover:bg-violet-100">Agora não</button>
            <button onClick={() => void saveRule()} disabled={ruleFor.text.trim().length < 2 || createRule.isPending}
              className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Criar regra</button>
          </div>
        </div>
      )}

      {list.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-gray-100 bg-white py-14 text-center shadow-sm">
          <Inbox className="mb-3 h-10 w-10 text-emerald-400" />
          <p className="text-sm font-semibold text-gray-600">Tudo revisado</p>
          <p className="mt-1 max-w-xs text-xs text-gray-400">Quando chegar algo sem categoria ou pelo Telegram, aparece aqui.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-100 bg-white px-4 py-2.5 shadow-sm">
            <label className="flex items-center gap-2 text-xs text-gray-600">
              <input type="checkbox" checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(list.map((t) => t.id)))}
                className="h-4 w-4 rounded border-gray-300" />
              {selected.size > 0 ? `${selected.size} selecionado${selected.size === 1 ? '' : 's'}` : 'Selecionar todos'}
            </label>
            {selected.size > 0 && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)} className={selectCls} aria-label="Categoria para os selecionados">
                  <option value="">Manter categoria</option>
                  <CategoryOptions categories={categories} />
                </select>
                <button onClick={() => void bulkApply()} disabled={review.isPending}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                  <CheckCheck className="h-3.5 w-3.5" /> Marcar como revisado
                </button>
              </div>
            )}
          </div>

          <ul className="divide-y divide-gray-50 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
            {list.map((t) => {
              const income = outflowAmount(t) < 0
              const account = accName(t.accountId)
              return (
                <li key={t.id} className={cn('flex flex-wrap items-center gap-3 px-4 py-3', selected.has(t.id) && 'bg-primary/[0.03]')}>
                  <input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Selecionar ${t.description}`} className="h-4 w-4 rounded border-gray-300" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-800">{t.description}</p>
                    <p className="flex items-center gap-1 text-[11px] text-gray-400">
                      {t.source === 'telegram' && <MessageCircle className="h-3 w-3 text-sky-500" aria-label="Telegram" />}
                      {t.source === 'pluggy' && <Landmark className="h-3 w-3 text-emerald-500" aria-label="Banco (Open Finance)" />}
                      {t.source === 'csv' && <Upload className="h-3 w-3" aria-label="Importado" />}
                      {t.date.slice(8, 10)}/{t.date.slice(5, 7)}{account ? ` · ${account}` : ''}
                    </p>
                  </div>
                  <span className={cn('whitespace-nowrap text-sm font-bold', income ? 'text-emerald-600' : 'text-gray-900')}>{formatCurrency(Math.abs(t.amount))}</span>
                  <select value={t.categoryId ?? ''} onChange={(e) => void setCategory(t, e.target.value)} className={selectCls} aria-label="Categoria">
                    <option value="">Sem categoria</option>
                    <CategoryOptions categories={categories} />
                  </select>
                  <select value={t.dependentId ?? ''} aria-label="Dependente"
                    onChange={(e) => void review.mutateAsync({ ids: [t.id], dependentId: e.target.value || null })}
                    className={cn(selectCls, 'hidden sm:block')}>
                    <option value="">Pessoal</option>
                    {(dependents ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  {t.categoryId && (
                    <button onClick={() => void review.mutateAsync({ ids: [t.id] })} title="Está certo"
                      className="rounded-lg border border-gray-200 px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-50">OK</button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
