import { useState } from 'react'
import { useBudgets, useSetBudget, useSetBudgetCap, useApplyBudgetSuggestions } from '@/hooks/useBudgets'
import type { BudgetRow } from '@financeiro/shared'
import { Target, Check, Pencil, Sparkles, Repeat, X } from 'lucide-react'
import MonthPicker, { currentMonth, monthLabel } from '@/components/MonthPicker'

function formatCurrency(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function parseCurrency(value: string): number {
  const cleaned = value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.')
  const n = Number(cleaned)
  return isNaN(n) || n < 0 ? 0 : Math.round(n * 100)
}

function toInput(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',')
}

export default function BudgetsSection() {
  const [month, setMonth] = useState(currentMonth)
  const { data, isLoading } = useBudgets(month)
  const applySuggestions = useApplyBudgetSuggestions()

  const rows = data?.rows ?? []
  const defined = rows.filter((r) => r.amount > 0)
  const suggestable = rows.filter((r) => r.amount === 0 && r.suggested > 0)
  const totalBudget = data?.totalBudget ?? 0
  const totalSpent = data?.totalSpent ?? 0
  const totalPct = totalBudget > 0 ? Math.min((totalSpent / totalBudget) * 100, 100) : 0

  // Com teto: primeiro as categorias com orçamento, depois as demais
  const sorted = [...rows].sort((a, b) => Number(b.amount > 0) - Number(a.amount > 0))

  return (
    <div className="space-y-5">
      <MonthPicker value={month} onChange={setMonth} className="justify-center" />

      <CapCard month={month} cap={data?.cap ?? null} inheritedFrom={data?.capInheritedFrom ?? null} spent={totalSpent} />

      {totalBudget > 0 && (
        <div className="rounded-xl border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-gray-500">Soma dos orçamentos por categoria</span>
            <span className="text-sm font-bold text-gray-900">{formatCurrency(defined.reduce((s, r) => s + r.spent, 0))} / {formatCurrency(totalBudget)}</span>
          </div>
          <div className="mt-2 h-2.5 w-full rounded-full bg-gray-100">
            <div className={`h-full rounded-full transition-all ${totalSpent > totalBudget ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${totalPct}%` }} />
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-gray-400">
              O teto vale para os meses seguintes até você mudar. {defined.length === 0 && 'Clique no lápis para começar.'}
            </p>
            {suggestable.length > 0 && (
              <button
                onClick={() => applySuggestions.mutate(month)}
                disabled={applySuggestions.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                title="Preenche as categorias sem teto com a média de gasto dos 3 meses anteriores"
              >
                <Sparkles className="h-3.5 w-3.5" /> Usar a média em {suggestable.length} categoria(s)
              </button>
            )}
          </div>
          <div className="space-y-2">
            {sorted.map((row) => (
              <BudgetItem key={`${row.categoryId}-${month}-${row.amount}`} row={row} month={month} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function CapCard({ month, cap, inheritedFrom, spent }: { month: string; cap: number | null; inheritedFrom: string | null; spent: number }) {
  const setCap = useSetBudgetCap()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const pct = cap ? Math.min((spent / cap) * 100, 100) : 0
  const over = cap != null && spent > cap

  function save() {
    setCap.mutate({ month, amount: parseCurrency(value) })
    setEditing(false)
  }

  return (
    <div className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <span className="text-sm font-medium text-gray-700">Teto geral do mês</span>
          {inheritedFrom && <p className="text-[11px] text-gray-400">Definido em {monthLabel(inheritedFrom)}</p>}
        </div>
        {editing ? (
          <div className="flex items-center gap-1">
            <span className="text-xs text-gray-400">R$</span>
            <input
              autoFocus value={value} inputMode="decimal" placeholder="0 remove"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }}
              className="w-28 rounded border border-primary/40 px-2 py-1 text-right text-sm focus:outline-none"
            />
            <button onClick={save} className="rounded p-1 text-emerald-500 hover:bg-emerald-50" title="Salvar"><Check className="h-3.5 w-3.5" /></button>
            <button onClick={() => setEditing(false)} className="rounded p-1 text-gray-400 hover:bg-gray-50" title="Cancelar"><X className="h-3.5 w-3.5" /></button>
          </div>
        ) : (
          <button onClick={() => { setValue(cap ? toInput(cap) : ''); setEditing(true) }} className="flex items-center gap-1.5 text-sm">
            {cap ? (
              <span className="font-bold text-gray-900">{formatCurrency(spent)} / {formatCurrency(cap)}</span>
            ) : (
              <span className="flex items-center gap-1 text-xs text-gray-400"><Target className="h-3.5 w-3.5" /> Definir teto geral</span>
            )}
            <Pencil className="h-3 w-3 text-gray-300" />
          </button>
        )}
      </div>
      {cap != null && (
        <>
          <div className="mt-2 h-2.5 w-full rounded-full bg-gray-100">
            <div className={`h-full rounded-full transition-all ${over ? 'bg-red-500' : pct >= 80 ? 'bg-amber-400' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className={`mt-1 text-[11px] ${over ? 'text-red-600' : 'text-gray-400'}`}>
            {over ? `Passou do teto em ${formatCurrency(spent - cap)}` : `Ainda pode gastar ${formatCurrency(cap - spent)} este mês`}
          </p>
        </>
      )}
    </div>
  )
}

function BudgetItem({ row, month }: { row: BudgetRow; month: string }) {
  const setBudget = useSetBudget()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(() => toInput(row.amount))

  const pct = Math.min(row.percentage, 100)
  const over = row.available > 0 && row.spent > row.available
  const near = row.available > 0 && !over && row.percentage >= 80

  function save(cents = parseCurrency(value)) {
    if (cents !== row.amount) {
      setBudget.mutate({ categoryId: row.categoryId, month, amount: cents })
    }
    setEditing(false)
  }

  function toggleRollover() {
    setBudget.mutate({ categoryId: row.categoryId, month, amount: row.amount, rollover: !row.rollover })
  }

  const barColor = over ? 'bg-red-500' : near ? 'bg-amber-400' : 'bg-primary'
  const dot = row.categoryColor ?? '#9ca3af'

  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: dot }} />
          <span className="truncate text-sm font-medium text-gray-800">{row.categoryName}</span>
          {row.inheritedFrom && <span className="hidden text-[10px] text-gray-400 sm:inline">desde {monthLabel(row.inheritedFrom)}</span>}
        </div>
        {editing ? (
          <div className="flex items-center gap-1">
            <span className="text-xs text-gray-400">R$</span>
            <input
              autoFocus value={value} inputMode="decimal"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }}
              className="w-24 rounded border border-primary/40 px-2 py-1 text-right text-sm focus:outline-none"
            />
            <button onClick={() => save()} className="rounded p-1 text-emerald-500 hover:bg-emerald-50" title="Salvar"><Check className="h-3.5 w-3.5" /></button>
          </div>
        ) : (
          <button onClick={() => setEditing(true)} className="flex items-center gap-1.5 text-sm">
            {row.amount > 0 ? (
              <span className="font-semibold text-gray-700">{formatCurrency(row.spent)} / {formatCurrency(row.available)}</span>
            ) : (
              <span className="flex items-center gap-1 text-xs text-gray-400">
                <Target className="h-3.5 w-3.5" /> Definir teto
                {row.spent > 0 && <span className="text-gray-500">· gasto {formatCurrency(row.spent)}</span>}
              </span>
            )}
            <Pencil className="h-3 w-3 text-gray-300" />
          </button>
        )}
      </div>

      {editing && row.suggested > 0 && (
        <button onClick={() => save(row.suggested)} className="mt-1.5 text-[11px] text-primary hover:underline">
          Usar a média dos últimos 3 meses: {formatCurrency(row.suggested)}
        </button>
      )}

      {row.amount > 0 && (
        <>
          <div className="mt-2 h-2 w-full rounded-full bg-gray-100">
            <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <p className={`text-[11px] ${over ? 'text-red-600' : near ? 'text-amber-600' : 'text-gray-400'}`}>
              {over
                ? `Estourou em ${formatCurrency(row.spent - row.available)}`
                : `Restam ${formatCurrency(row.remaining)} (${row.percentage.toFixed(0)}% usado)`}
              {row.carryOver > 0 && <span className="text-emerald-600"> · inclui {formatCurrency(row.carryOver)} de sobra</span>}
            </p>
            <button
              onClick={toggleRollover}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${row.rollover ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-50 text-gray-400 hover:text-gray-600'}`}
              title="Quando ligado, o que sobrar passa para o mês seguinte"
            >
              <Repeat className="h-3 w-3" /> {row.rollover ? 'Acumula sobra' : 'Acumular sobra'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
