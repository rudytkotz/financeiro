import { useState } from 'react'
import { Sparkles, Plus, Trash2, Wand2 } from 'lucide-react'
import { useRules, useCreateRule, useDeleteRule, useApplyRules } from '@/hooks/useBills'
import { useCategories } from '@/hooks/useCategories'
import { useDependents } from '@/hooks/useDependents'
import { useAccounts } from '@/hooks/useAccounts'
import AccountSelect from '@/components/AccountSelect'
import { toast } from '@/lib/toast'
import { CategoryOptions } from '@/lib/categories'

const inputCls = 'w-full rounded-lg border border-gray-200 bg-gray-50/50 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/20'

/**
 * Regras automáticas: "se a descrição contém X, então categoria / dependente /
 * conta". Valem na importação, no Telegram e no formulário de lançamento.
 */
export default function RulesSection() {
  const { data: rules, isLoading } = useRules()
  const { data: categories } = useCategories()
  const { data: dependents } = useDependents()
  const { data: accounts } = useAccounts()
  const createRule = useCreateRule()
  const deleteRule = useDeleteRule()
  const applyRules = useApplyRules()

  const [matchText, setMatchText] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [dependentId, setDependentId] = useState('')
  const [accountId, setAccountId] = useState('')
  const [error, setError] = useState('')

  const catName = (id: string | null) => categories?.find((c) => c.id === id)?.name
  const depName = (id: string | null) => dependents?.find((d) => d.id === id)?.name
  const accName = (id: string | null) => accounts?.find((a) => a.id === id)?.name

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (matchText.trim().length < 2) return setError('Digite pelo menos 2 letras.')
    if (!categoryId && !dependentId && !accountId) return setError('Escolha categoria, dependente ou conta.')
    setError('')
    await createRule.mutateAsync({
      matchText: matchText.trim(),
      categoryId: categoryId || null,
      dependentId: dependentId || null,
      accountId: accountId || null,
    })
    setMatchText(''); setCategoryId(''); setDependentId(''); setAccountId('')
  }

  async function apply(onlyUncategorized: boolean) {
    const { updated } = await applyRules.mutateAsync({ onlyUncategorized })
    toast.success(updated > 0 ? `${updated} lançamento${updated === 1 ? '' : 's'} atualizado${updated === 1 ? '' : 's'}` : 'Nenhum lançamento precisou mudar')
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <div className="rounded-xl bg-violet-100 p-2.5"><Sparkles className="h-5 w-5 text-violet-600" /></div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Regras automáticas</h1>
          <p className="mt-0.5 text-xs text-gray-400">Se a descrição contém o texto, o lançamento já entra com a categoria, o dependente ou a conta escolhidos. Vale para importação, Telegram e novo lançamento. Maiúsculas e acentos não importam.</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-3 rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-gray-700">Nova regra</h2>
        <div>
          <label htmlFor="rule-text" className="mb-1 block text-xs font-medium text-gray-500">Se a descrição contém</label>
          <input id="rule-text" value={matchText} onChange={(e) => setMatchText(e.target.value)} placeholder="Ex: uber, ifood, farmácia" className={inputCls} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="rule-cat" className="mb-1 block text-xs font-medium text-gray-500">Categoria</label>
            <select id="rule-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls}>
              <option value="">Não mudar</option>
              <CategoryOptions categories={categories} />
            </select>
          </div>
          <div>
            <label htmlFor="rule-dep" className="mb-1 block text-xs font-medium text-gray-500">Dependente</label>
            <select id="rule-dep" value={dependentId} onChange={(e) => setDependentId(e.target.value)} className={inputCls}>
              <option value="">Não mudar</option>
              {(dependents ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="rule-acc" className="mb-1 block text-xs font-medium text-gray-500">Conta/cartão</label>
            <AccountSelect id="rule-acc" accounts={accounts ?? []} value={accountId} onChange={setAccountId} emptyLabel="Não mudar" className={inputCls} />
          </div>
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex justify-end">
          <button type="submit" disabled={createRule.isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            <Plus className="h-4 w-4" /> Salvar regra
          </button>
        </div>
      </form>

      {isLoading ? (
        <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
      ) : (rules ?? []).length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">Nenhuma regra ainda. Dica: em Transações › Para revisar, ao escolher a categoria de um lançamento, o app oferece criar a regra.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button onClick={() => void apply(true)} disabled={applyRules.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              <Wand2 className="h-3.5 w-3.5" /> Aplicar nos lançamentos sem categoria
            </button>
            <button onClick={() => void apply(false)} disabled={applyRules.isPending}
              title="Também troca categoria, dependente e conta já preenchidos"
              className="rounded-lg px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-50 disabled:opacity-50">
              Aplicar em todos
            </button>
          </div>
          <ul className="divide-y divide-gray-50 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
            {(rules ?? []).map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 text-sm">
                  <span className="text-gray-500">Contém </span>
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-800">{r.matchText}</span>
                  <span className="text-gray-500"> → </span>
                  <span className="text-gray-800">
                    {[catName(r.categoryId), depName(r.dependentId) && `👤 ${depName(r.dependentId)}`, accName(r.accountId) && `🏦 ${accName(r.accountId)}`].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <button onClick={() => deleteRule.mutate(r.id)} aria-label={`Excluir regra ${r.matchText}`}
                  className="rounded-lg p-1.5 text-gray-300 hover:bg-red-50 hover:text-red-500"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
