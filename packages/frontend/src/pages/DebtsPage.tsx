import { useState } from 'react'
import { useDebts, useDebt, useCreateDebt, useDeleteDebt, usePrepayDebt, simulatePrepayment } from '@/hooks/useDebts'
import { useAccounts } from '@/hooks/useAccounts'
import { useCategories } from '@/hooks/useCategories'
import AccountSelect from '@/components/AccountSelect'
import { CategoryOptions } from '@/lib/categories'
import type { Debt, PrepaymentSimulation } from '@financeiro/shared'
import { Landmark, Plus, Trash2, ChevronDown, ChevronUp, Calculator, X } from 'lucide-react'

function fmt(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
function parseCurrency(value: string): number {
  const n = Number(value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.'))
  return isNaN(n) || n < 0 ? 0 : Math.round(n * 100)
}
function br(dateISO: string) {
  return dateISO.split('-').reverse().join('/')
}
/** Taxa anual (%) → mensal equivalente (%). */
function annualToMonthly(a: number) {
  return (Math.pow(1 + a / 100, 1 / 12) - 1) * 100
}

const KIND_LABEL: Record<string, string> = { financiamento: 'Financiamento', emprestimo: 'Empréstimo', outro: 'Dívida' }

export default function DebtsPage() {
  const { data: debts, isLoading } = useDebts()
  const [showForm, setShowForm] = useState(false)
  const active = (debts ?? []).filter((d) => !d.archived && d.balance > 0)
  const total = active.reduce((s, d) => s + d.balance, 0)
  const monthly = active.reduce((s, d) => s + (d.nextPayment?.amount ?? 0), 0)
  const interest = active.reduce((s, d) => s + d.remainingInterest, 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900 md:text-2xl">Dívidas e financiamentos</h1>
          <p className="text-sm text-gray-500">Saldo devedor, parcelas e simulação de amortização</p>
        </div>
        <button onClick={() => setShowForm((v) => !v)} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">
          {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {showForm ? 'Fechar' : 'Nova dívida'}
        </button>
      </div>

      {active.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat label="Saldo devedor" value={fmt(total)} cls="border-l-red-400 text-red-600" />
          <Stat label="Parcelas por mês" value={fmt(monthly)} cls="border-l-amber-400 text-gray-800" />
          <Stat label="Juros que ainda vai pagar" value={fmt(interest)} cls="border-l-gray-300 text-gray-800" />
        </div>
      )}

      {showForm && <DebtForm onDone={() => setShowForm(false)} />}

      {isLoading ? (
        <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
      ) : (debts ?? []).length === 0 && !showForm ? (
        <div className="rounded-xl border border-dashed bg-white px-6 py-10 text-center">
          <Landmark className="mx-auto h-8 w-8 text-gray-300" />
          <p className="mt-2 text-sm font-semibold text-gray-700">Nenhuma dívida cadastrada</p>
          <p className="mt-1 text-xs text-gray-500">Cadastre financiamentos e empréstimos para ver o saldo devedor, gerar as parcelas como contas a pagar e simular antecipações.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {(debts ?? []).map((d) => <DebtCard key={d.id} debt={d} />)}
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, cls }: { label: string; value: string; cls: string }) {
  const [border, text] = cls.split(' ')
  return (
    <div className={`rounded-2xl border border-l-4 ${border} bg-white p-4 shadow-sm`}>
      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${text}`}>{value}</p>
    </div>
  )
}

function DebtForm({ onDone }: { onDone: () => void }) {
  const create = useCreateDebt()
  const { data: accounts } = useAccounts()
  const { data: categories } = useCategories()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'financiamento' | 'emprestimo' | 'outro'>('financiamento')
  const [principal, setPrincipal] = useState('')
  const [rate, setRate] = useState('')
  const [rateUnit, setRateUnit] = useState<'mes' | 'ano'>('mes')
  const [installments, setInstallments] = useState('')
  const [system, setSystem] = useState<'price' | 'sac'>('price')
  const [firstDueDate, setFirstDueDate] = useState('')
  const [paidBefore, setPaidBefore] = useState('')
  const [accountId, setAccountId] = useState('')
  const [categoryId, setCategoryId] = useState(() => (categories ?? []).find((c) => c.name === 'Dívidas e empréstimos')?.id ?? '')
  const [error, setError] = useState<string | null>(null)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const p = parseCurrency(principal)
    const r = Number(rate.replace(',', '.'))
    const n = parseInt(installments, 10)
    if (!name.trim() || p <= 0 || isNaN(r) || !n || !firstDueDate) { setError('Preencha nome, valor, taxa, parcelas e o 1º vencimento.'); return }
    const monthlyRate = rateUnit === 'ano' ? annualToMonthly(r) : r
    create.mutate({
      name: name.trim(), kind, principal: p, monthlyRate: Math.round(monthlyRate * 10000) / 10000, installments: n, system,
      firstDueDate, paidBefore: parseInt(paidBefore, 10) || 0, accountId: accountId || null, categoryId: categoryId || null,
    }, { onSuccess: onDone, onError: (err) => setError((err as { response?: { data?: { message?: string } } }).response?.data?.message ?? 'Erro ao salvar.') })
  }

  const input = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20'
  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-3 rounded-2xl border bg-white p-5 shadow-sm sm:grid-cols-2">
      <label className="text-xs font-medium text-gray-600">Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Financiamento do carro" className={input} /></label>
      <label className="text-xs font-medium text-gray-600">Tipo
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={input}>
          <option value="financiamento">Financiamento</option><option value="emprestimo">Empréstimo</option><option value="outro">Outra dívida</option>
        </select>
      </label>
      <label className="text-xs font-medium text-gray-600">Valor financiado (R$)<input value={principal} onChange={(e) => setPrincipal(e.target.value)} inputMode="decimal" placeholder="50.000,00" className={input} /></label>
      <label className="text-xs font-medium text-gray-600">Taxa de juros (%)
        <div className="flex gap-2">
          <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="1,49" className={input} />
          <select value={rateUnit} onChange={(e) => setRateUnit(e.target.value as 'mes' | 'ano')} className="rounded-xl border border-gray-200 px-2 text-sm">
            <option value="mes">ao mês</option><option value="ano">ao ano</option>
          </select>
        </div>
      </label>
      <label className="text-xs font-medium text-gray-600">Número de parcelas<input value={installments} onChange={(e) => setInstallments(e.target.value)} inputMode="numeric" placeholder="48" className={input} /></label>
      <label className="text-xs font-medium text-gray-600">Sistema
        <select value={system} onChange={(e) => setSystem(e.target.value as 'price' | 'sac')} className={input}>
          <option value="price">Price (parcelas iguais)</option><option value="sac">SAC (parcelas decrescentes)</option>
        </select>
      </label>
      <label className="text-xs font-medium text-gray-600">1º vencimento<input type="date" value={firstDueDate} onChange={(e) => setFirstDueDate(e.target.value)} className={input} /></label>
      <label className="text-xs font-medium text-gray-600">Parcelas já pagas<input value={paidBefore} onChange={(e) => setPaidBefore(e.target.value)} inputMode="numeric" placeholder="0" className={input} /></label>
      <label className="text-xs font-medium text-gray-600">Conta que paga as parcelas
        <AccountSelect accounts={accounts ?? []} value={accountId} onChange={setAccountId} emptyLabel="Sem conta" className={input} />
      </label>
      <label className="text-xs font-medium text-gray-600">Categoria
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={input}>
          <option value="">Sem categoria</option><CategoryOptions categories={categories} kind="despesa" />
        </select>
      </label>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="sm:col-span-2">
        <button type="submit" disabled={create.isPending} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {create.isPending ? 'Salvando...' : 'Salvar dívida'}
        </button>
        <p className="mt-2 text-[11px] text-gray-400">As parcelas do mês atual e do próximo aparecem em Transações › A pagar. Ao marcar como paga, o saldo devedor diminui.</p>
      </div>
    </form>
  )
}

function DebtCard({ debt }: { debt: Debt }) {
  const [open, setOpen] = useState(false)
  const [simOpen, setSimOpen] = useState(false)
  const del = useDeleteDebt()
  const pct = debt.principal > 0 ? Math.min(100, Math.max(0, ((debt.principal - debt.balance) / debt.principal) * 100)) : 0
  const done = debt.balance <= 0
  return (
    <div className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-800">{debt.name}</p>
          <p className="text-[11px] text-gray-400">
            {KIND_LABEL[debt.kind] ?? 'Dívida'} · {debt.system === 'sac' ? 'SAC' : 'Price'} · {debt.monthlyRate.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}% a.m.
          </p>
        </div>
        <div className="text-right">
          <p className="text-[11px] text-gray-400">Saldo devedor</p>
          <p className={`text-lg font-bold ${done ? 'text-emerald-600' : 'text-gray-900'}`}>{done ? 'Quitada 🎉' : fmt(debt.balance)}</p>
        </div>
      </div>
      <div className="mt-3 h-2 w-full rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500">
        <span>{debt.paidCount} de {debt.totalInstallments} parcelas pagas</span>
        {debt.nextPayment && <span>Próxima: {fmt(debt.nextPayment.amount)} em {br(debt.nextPayment.dueDate)}</span>}
        {debt.endDate && !done && <span>Termina em {br(debt.endDate)}</span>}
        {!done && <span>Juros restantes: {fmt(debt.remainingInterest)}</span>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {!done && (
          <button onClick={() => setSimOpen((v) => !v)} className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10">
            <Calculator className="h-3.5 w-3.5" /> Antecipar / simular
          </button>
        )}
        <button onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Tabela de parcelas
        </button>
        <button onClick={() => { if (confirm(`Excluir "${debt.name}"? As parcelas ainda não pagas também saem.`)) del.mutate(debt.id) }} className="ml-auto rounded-lg p-1.5 text-gray-300 hover:bg-red-50 hover:text-red-500" title="Excluir">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {simOpen && <PrepayPanel debt={debt} onDone={() => setSimOpen(false)} />}
      {open && <Schedule id={debt.id} />}
    </div>
  )
}

function PrepayPanel({ debt, onDone }: { debt: Debt; onDone: () => void }) {
  const prepay = usePrepayDebt()
  const { data: accounts } = useAccounts()
  const [value, setValue] = useState('')
  const [mode, setMode] = useState<'prazo' | 'parcela'>('prazo')
  const [fromAccountId, setFromAccountId] = useState(debt.accountId ?? '')
  const [sim, setSim] = useState<PrepaymentSimulation | null>(null)
  const [busy, setBusy] = useState(false)

  async function simulate() {
    const amount = parseCurrency(value)
    if (amount <= 0) return
    setBusy(true)
    try { setSim(await simulatePrepayment(debt.id, { amount, mode })) } finally { setBusy(false) }
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-gray-600">Valor (R$)
          <input value={value} onChange={(e) => { setValue(e.target.value); setSim(null) }} inputMode="decimal" className="block w-32 rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
        </label>
        <label className="text-xs font-medium text-gray-600">Reduzir
          <select value={mode} onChange={(e) => { setMode(e.target.value as 'prazo' | 'parcela'); setSim(null) }} className="block rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="prazo">o prazo (menos parcelas)</option><option value="parcela">o valor da parcela</option>
          </select>
        </label>
        <button onClick={simulate} disabled={busy} className="rounded-lg border border-primary/40 bg-white px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50">Simular</button>
      </div>
      {sim && (
        <div className="rounded-lg bg-white p-3 text-xs text-gray-700">
          <p>Economia de juros: <strong className="text-emerald-600">{fmt(sim.interestSaved)}</strong></p>
          {sim.installmentsSaved > 0 && <p>Termina {sim.installmentsSaved} parcela(s) antes ({sim.before.installments} → {sim.after.installments}).</p>}
          {mode === 'parcela' && sim.after.nextPayment != null && sim.before.nextPayment != null && (
            <p>Parcela passa de {fmt(sim.before.nextPayment)} para {fmt(sim.after.nextPayment)}.</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <AccountSelect accounts={accounts ?? []} value={fromAccountId} onChange={setFromAccountId} emptyLabel="Sem conta" className="rounded-lg border border-gray-200 px-2 py-1.5 text-xs" />
            <button
              onClick={() => prepay.mutate({ id: debt.id, payload: { amount: parseCurrency(value), mode, fromAccountId: fromAccountId || null } }, { onSuccess: onDone })}
              disabled={prepay.isPending}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              Registrar amortização
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Schedule({ id }: { id: string }) {
  const { data, isLoading } = useDebt(id)
  if (isLoading || !data) return <div className="py-4 text-center text-xs text-gray-400">Carregando...</div>
  return (
    <div className="mt-3 max-h-80 overflow-auto rounded-lg border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-gray-50 text-gray-500">
          <tr><th className="px-2 py-1.5 text-left">#</th><th className="px-2 text-left">Vencimento</th><th className="px-2 text-right">Parcela</th><th className="px-2 text-right">Juros</th><th className="px-2 text-right">Amortização</th><th className="px-2 text-right">Saldo</th></tr>
        </thead>
        <tbody>
          {data.schedule.map((r) => (
            <tr key={r.number} className={`border-t ${r.paid ? 'text-gray-400' : 'text-gray-700'}`}>
              <td className="px-2 py-1">{r.number}{r.paid && ' ✓'}</td>
              <td className="px-2">{br(r.dueDate)}</td>
              <td className="px-2 text-right">{fmt(r.payment)}</td>
              <td className="px-2 text-right">{fmt(r.interest)}</td>
              <td className="px-2 text-right">{fmt(r.amortization)}</td>
              <td className="px-2 text-right">{fmt(r.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
