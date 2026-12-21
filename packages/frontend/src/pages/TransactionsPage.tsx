import { useMemo, useState, useCallback, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useTransactions } from '@/hooks/useTransactions'
import { useCategories } from '@/hooks/useCategories'
import { useDependents } from '@/hooks/useDependents'
import { useAccounts } from '@/hooks/useAccounts'
import {
  useCreateTransaction,
  useUpdateTransaction,
  useDeleteTransaction,
  useDeleteAllTransactions,
} from '@/hooks/useMutations'
import TransactionModal from '@/components/TransactionModal'
import ConfirmDialog from '@/components/ConfirmDialog'
import DependentSelector from '@/components/DependentSelector'
import MonthPicker from '@/components/MonthPicker'
import DependentMultiSelect, { PERSONAL_ID } from '@/components/DependentMultiSelect'
import type { Transaction, Category, Dependent, Account } from '@financeiro/shared'
import {
  ArrowUpDown, ArrowUp, ArrowDown, Trash2,
  CreditCard, Smartphone, Wallet, Banknote,
  Search, Filter, Plus, X,
  ArrowLeftRight, Upload, Tag, Target, Repeat, Download, Users, MoreHorizontal,
  CalendarClock, Inbox, Sparkles, CheckCircle2, Clock, List, Table2, ChevronRight,
} from 'lucide-react'
import { categoryIcon, categoryColor } from '@/lib/categoryIcon'
import { PageSkeleton } from '@/components/Skeleton'
import { api } from '@/lib/api'
import { ImportSection } from './ImportPage'
import { CategoriesSection } from './CategoriesPage'
import { DependentsSection } from './DependentsPage'
import BudgetsSection from './BudgetsSection'
import RecurringSection from './RecurringSection'
import SearchSection from './SearchSection'
import BillsSection from './BillsSection'
import ReviewSection from './ReviewSection'
import RulesSection from './RulesSection'
import { useReviewCount, usePayTransaction, useUnpayTransaction } from '@/hooks/useBills'
import { cn, outflowAmount } from '@/lib/utils'
import { CategoryOptions } from '@/lib/categories'
import { formatBRL, formatBRLShort } from '@/lib/money'

// ---------------------------------------------------------------------------
const PAYMENT_METHODS = [
  { value: 'credito', label: 'Crédito', shortLabel: 'Créd', icon: CreditCard, color: 'text-blue-600', bg: 'bg-blue-50', border: 'border-blue-200', dot: 'bg-blue-500' },
  { value: 'pix', label: 'Pix', shortLabel: 'Pix', icon: Smartphone, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-200', dot: 'bg-emerald-500' },
  { value: 'debito', label: 'Débito', shortLabel: 'Déb', icon: Wallet, color: 'text-violet-600', bg: 'bg-violet-50', border: 'border-violet-200', dot: 'bg-violet-500' },
  { value: 'dinheiro', label: 'Dinheiro', shortLabel: 'Din', icon: Banknote, color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-200', dot: 'bg-amber-500' },
  { value: 'outros', label: 'Outros', shortLabel: 'Out', icon: Wallet, color: 'text-slate-600', bg: 'bg-slate-50', border: 'border-slate-200', dot: 'bg-slate-500' },
] as const

function getPm(method: string) {
  return PAYMENT_METHODS.find((m) => m.value === method) ?? PAYMENT_METHODS[4]
}

function getCurrentMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function formatCurrency(cents: number) {
  return formatBRL(cents)
}

function formatShortCurrency(cents: number) {
  return formatBRLShort(cents)
}

function formatDate(iso: string) {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

/** Baixa o CSV de transações do mês (via axios para carregar o token de auth). */
async function exportTransactionsCsv(month: string) {
  const { data } = await api.get('/api/export/transactions.csv', {
    params: { month },
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([data], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `transacoes-${month}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.URL.revokeObjectURL(url)
}

type SortField = 'date' | 'description' | 'amount' | 'installment' | 'category' | 'dependent' | 'paymentMethod'
type SortDir = 'asc' | 'desc'

// ===========================================================================
function TransactionsSection({ onGoToImport }: { onGoToImport?: () => void }) {
  const location = useLocation()
  // Outras telas (Painel, Contas) podem abrir esta já filtrada
  const navState = location.state as {
    month?: string; accountId?: string; categoryId?: string; dependentIds?: string[]; paymentMethod?: string; openNew?: number
  } | null
  const initialMonth = navState?.month ?? getCurrentMonth()
  const [month, setMonth] = useState(initialMonth)
  const [categoryId, setCategoryId] = useState(navState?.categoryId ?? '')
  // Vários dependentes ao mesmo tempo; PERSONAL_ID = Pessoal (sem dependente). Vazio = todos.
  const [dependentIds, setDependentIds] = useState<string[]>(navState?.dependentIds ?? [])
  const [accountId, setAccountId] = useState(navState?.accountId ?? '')
  const [paymentMethodFilter, setPaymentMethodFilter] = useState(navState?.paymentMethod ?? '')
  const [searchText, setSearchText] = useState('')
  const [sortField, setSortField] = useState<SortField>('date')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [showFilters, setShowFilters] = useState(!!navState?.accountId)

  const [modalOpen, setModalOpen] = useState(false)
  // Lista (estilo app de banco) ou planilha (edição rápida na tabela); fica lembrado
  const [view, setView] = useState<'lista' | 'planilha'>(() => (localStorage.getItem('tx_view') === 'planilha' ? 'planilha' : 'lista'))
  function changeView(v: 'lista' | 'planilha') { setView(v); localStorage.setItem('tx_view', v) }
  // Botão "+" / "Nova transação" do menu: abre o formulário (de qualquer tela)
  const openNewSignal = navState?.openNew
  useEffect(() => {
    if (openNewSignal) { setEditingTransaction(null); setModalOpen(true) }
  }, [openNewSignal])
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [transactionToDelete, setTransactionToDelete] = useState<Transaction | null>(null)
  const [deleteAllDialogOpen, setDeleteAllDialogOpen] = useState(false)

  const filterParams = useMemo(() => {
    // Busca o mês inteiro; todos os filtros são aplicados aqui no frontend, para
    // os painéis "Por categoria"/"Por dependente" continuarem mostrando o mês todo.
    const p: Record<string, string> = { month }
    return p
  }, [month])

  const { data: transactionsData, isLoading } = useTransactions(filterParams)
  // Estabiliza a referência do array para não desestabilizar os useMemo abaixo.
  // Transferências (kind 'transfer') não entram na lista de despesas/receitas —
  // elas apenas movem dinheiro entre contas e têm sua própria visão.
  const rawTransactions = useMemo(
    () => (transactionsData?.transactions ?? []).filter((t) => !['transfer', 'ajuste'].includes((t as { kind?: string }).kind ?? '')),
    [transactionsData],
  )
  const { data: categories } = useCategories()
  const { data: dependents } = useDependents()
  const { data: accounts } = useAccounts()

  const createMutation = useCreateTransaction()
  const updateMutation = useUpdateTransaction()
  const deleteMutation = useDeleteTransaction()
  const deleteAllMutation = useDeleteAllTransactions()

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>()
    if (categories) for (const c of categories) map.set(c.id, c.name)
    return map
  }, [categories])

  // Filter + sort
  const transactions = useMemo(() => {
    let list = rawTransactions
    if (categoryId === '__none__') list = list.filter((t) => !t.categoryId)
    else if (categoryId) list = list.filter((t) => t.categoryId === categoryId)
    if (dependentIds.length > 0) {
      const selected = new Set(dependentIds)
      list = list.filter((t) => selected.has(t.dependentId ?? PERSONAL_ID))
    }
    if (paymentMethodFilter) list = list.filter((t) => (t as any).paymentMethod === paymentMethodFilter)
    if (accountId) list = list.filter((t) => t.accountId === accountId)
    if (searchText.trim()) {
      const q = searchText.toLowerCase()
      list = list.filter((t) => t.description.toLowerCase().includes(q))
    }
    return [...list].sort((a, b) => {
      let cmp = 0
      if (sortField === 'date') cmp = a.date.localeCompare(b.date)
      else if (sortField === 'description') cmp = a.description.localeCompare(b.description, 'pt-BR', { sensitivity: 'base' })
      else if (sortField === 'amount') cmp = a.amount - b.amount
      else if (sortField === 'installment') {
        const ai = a.installmentTotal ?? 0
        const bi = b.installmentTotal ?? 0
        cmp = ai - bi
      }
      else if (sortField === 'category') {
        const ac = categoryMap.get(a.categoryId ?? '') ?? ''
        const bc = categoryMap.get(b.categoryId ?? '') ?? ''
        cmp = ac.localeCompare(bc, 'pt-BR', { sensitivity: 'base' })
      }
      else if (sortField === 'dependent') {
        const ad = (dependents ?? []).find(d => d.id === a.dependentId)?.name ?? ''
        const bd = (dependents ?? []).find(d => d.id === b.dependentId)?.name ?? ''
        cmp = ad.localeCompare(bd, 'pt-BR', { sensitivity: 'base' })
      }
      else if (sortField === 'paymentMethod') {
        const ap = (a as any).paymentMethod ?? ''
        const bp = (b as any).paymentMethod ?? ''
        cmp = ap.localeCompare(bp)
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
  }, [rawTransactions, categoryId, dependentIds, accountId, paymentMethodFilter, searchText, sortField, sortDir, categoryMap, dependents])

  // Receitas entram como entrada (sinal invertido), junto com reembolsos
  const total = useMemo(() => transactions.reduce((s, t) => s + outflowAmount(t), 0), [transactions])
  const totalExpenses = useMemo(() => transactions.filter(t => outflowAmount(t) > 0).reduce((s, t) => s + outflowAmount(t), 0), [transactions])
  const totalRefunds  = useMemo(() => transactions.filter(t => outflowAmount(t) < 0).reduce((s, t) => s + outflowAmount(t), 0), [transactions])
  // Os painéis "Por categoria" e "Por dependente" mostram o mês inteiro (sem filtro),
  // então o percentual usa o total do mês inteiro também.
  const rawTotalExpenses = useMemo(() => rawTransactions.filter(t => outflowAmount(t) > 0).reduce((s, t) => s + outflowAmount(t), 0), [rawTransactions])
  const uncategorized = useMemo(() => rawTransactions.filter(t => !t.categoryId).length, [rawTransactions])

  // Summary by payment method
  const pmSummary = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of transactions) {
      if (t.kind === 'receita') continue // painel de gastos: receitas não entram
      const pm = (t as any).paymentMethod || 'credito'
      map.set(pm, (map.get(pm) ?? 0) + outflowAmount(t))
    }
    return PAYMENT_METHODS.filter((pm) => map.has(pm.value)).map((pm) => ({ ...pm, total: map.get(pm.value)! }))
  }, [transactions])

  // Summary by category — usa rawTransactions para mostrar todas as categorias
  // independente do filtro ativo
  const catSummary = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>()
    for (const t of rawTransactions) {
      if (t.kind === 'receita') continue // painel de gastos: receitas não entram
      const key = t.categoryId ?? '__none__'
      const name = t.categoryId ? (categoryMap.get(t.categoryId) ?? 'Sem categoria') : 'Sem categoria'
      const prev = map.get(key) ?? { name, total: 0, count: 0 }
      map.set(key, { name, total: prev.total + outflowAmount(t), count: prev.count + 1 })
    }
    return [...map.entries()]
      .map(([id, v]) => ({ id, ...v })) // manter id original: '__none__' para sem categoria
      .sort((a, b) => b.total - a.total)
  }, [rawTransactions, categoryMap])

  // Summary by dependent
  const depSummary = useMemo(() => {
    // Usar rawTransactions para o painel de dependentes sempre mostrar todos,
    // independente do filtro ativo
    const map = new Map<string, { name: string; total: number; count: number }>()
    for (const t of rawTransactions) {
      if (t.kind === 'receita') continue // painel de gastos: receitas não entram
      const key = t.dependentId ?? '__none__'
      const dep = t.dependentId ? (dependents ?? []).find(d => d.id === t.dependentId) : null
      if (!dep && t.dependentId) continue // skip unknown
      const name = dep ? dep.name : 'Pessoal'
      const prev = map.get(key) ?? { name, total: 0, count: 0 }
      map.set(key, { name, total: prev.total + outflowAmount(t), count: prev.count + 1 })
    }
    return [...map.entries()]
      .map(([id, v]) => ({ id, ...v })) // manter id original: '__none__' para pessoal
      .sort((a, b) => b.total - a.total)
  }, [rawTransactions, dependents])

  const activeFilterCount = [categoryId, dependentIds.length > 0, accountId, paymentMethodFilter, searchText].filter(Boolean).length

  // Filtros ativos em forma de "chips" removíveis
  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; onRemove: () => void }[] = []
    if (searchText.trim()) chips.push({ key: 'q', label: `Busca: "${searchText.trim()}"`, onRemove: () => setSearchText('') })
    if (categoryId) chips.push({ key: 'cat', label: categoryId === '__none__' ? 'Sem categoria' : (categoryMap.get(categoryId) ?? 'Categoria'), onRemove: () => setCategoryId('') })
    for (const id of dependentIds) {
      const name = id === PERSONAL_ID ? 'Pessoal' : (dependents ?? []).find((d) => d.id === id)?.name ?? 'Dependente'
      chips.push({ key: `dep-${id}`, label: name, onRemove: () => setDependentIds((prev) => prev.filter((x) => x !== id)) })
    }
    if (paymentMethodFilter) chips.push({ key: 'pm', label: getPm(paymentMethodFilter).label, onRemove: () => setPaymentMethodFilter('') })
    if (accountId) chips.push({ key: 'acc', label: (accounts ?? []).find((a) => a.id === accountId)?.name ?? 'Conta', onRemove: () => setAccountId('') })
    return chips
  }, [searchText, categoryId, categoryMap, dependentIds, dependents, paymentMethodFilter, accountId, accounts])

  // Handlers
  const handleSort = useCallback((field: SortField) => {
    setSortField((prev) => {
      if (prev === field) { setSortDir((d) => d === 'asc' ? 'desc' : 'asc'); return field }
      setSortDir(field === 'amount' || field === 'installment' ? 'desc' : 'asc'); return field
    })
  }, [])
  const clearFilters = () => { setCategoryId(''); setDependentIds([]); setAccountId(''); setPaymentMethodFilter(''); setSearchText('') }
  function handleOpenCreate() { setEditingTransaction(null); setModalOpen(true) }
  function handleOpenEdit(t: Transaction) { setEditingTransaction(t); setModalOpen(true) }
  function handleCloseModal() { setModalOpen(false); setEditingTransaction(null) }
  async function handleSubmit(data: { date: string; description: string; amount: number; categoryId: string; dependentId: string | null; accountId: string | null; kind: 'despesa' | 'receita'; operationType: 'despesa' | 'reembolso'; installmentTotal: number; paymentMethod: string; tags: string | null; attachmentUrl: string | null; attachmentName: string | null; paid?: boolean }) {
    if (editingTransaction) await updateMutation.mutateAsync({ id: editingTransaction.id, payload: data })
    else await createMutation.mutateAsync(data)
  }
  function handleOpenDelete(t: Transaction) { setTransactionToDelete(t); setDeleteDialogOpen(true) }
  async function handleConfirmDelete() { if (!transactionToDelete) return; await deleteMutation.mutateAsync(transactionToDelete.id); setDeleteDialogOpen(false); setTransactionToDelete(null) }
  async function handleConfirmDeleteAll() { await deleteAllMutation.mutateAsync(month); setDeleteAllDialogOpen(false) }

  const payMutation = usePayTransaction()
  const unpayMutation = useUnpayTransaction()
  const togglePaid = useCallback((t: Transaction) => {
    if (t.paid === false) payMutation.mutate({ id: t.id })
    else unpayMutation.mutate(t.id)
  }, [payMutation, unpayMutation])

  const saveDesc = useCallback(async (id: string, v: string, o: string) => { const x = v.trim(); if (!x || x === o) return; await updateMutation.mutateAsync({ id, payload: { description: x } }) }, [updateMutation])
  const saveCat = useCallback(async (id: string, v: string, o: string) => { if (v === o) return; await updateMutation.mutateAsync({ id, payload: { categoryId: v || null } as any }) }, [updateMutation])
  const savePm = useCallback(async (id: string, v: string) => { await updateMutation.mutateAsync({ id, payload: { paymentMethod: v } as any }) }, [updateMutation])
  const saveAcc = useCallback(async (id: string, v: string, o: string) => { if (v === (o || '')) return; await updateMutation.mutateAsync({ id, payload: { accountId: v || null } as any }) }, [updateMutation])
  const saveAmt = useCallback(async (id: string, display: string, orig: number) => {
    const n = Number(display.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.'))
    if (isNaN(n) || n === 0) return; const c = Math.round(n * 100); if (c === orig) return
    await updateMutation.mutateAsync({ id, payload: { amount: c } })
  }, [updateMutation])

  function SortBtn({ field, children }: { field: SortField; children: React.ReactNode }) {
    const active = sortField === field
    return (
      <button onClick={() => handleSort(field)} className={`inline-flex items-center gap-1 font-semibold text-[11px] uppercase tracking-wider select-none transition ${active ? 'text-primary' : 'text-gray-400 hover:text-gray-600'}`}>
        {children}
        {!active && <ArrowUpDown className="h-3 w-3 opacity-50" />}
        {active && sortDir === 'asc' && <ArrowUp className="h-3 w-3" />}
        {active && sortDir === 'desc' && <ArrowDown className="h-3 w-3" />}
      </button>
    )
  }

  return (
    <div className="space-y-5">
      {/* ── HEADER ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Transações</h1>
          <p className="text-xs text-gray-400 mt-0.5">Despesas e receitas do mês</p>
        </div>
        <div className="flex items-center gap-2">
          {rawTransactions.length > 0 && (
            <MoreMenu
              items={[
                { label: 'Exportar mês (CSV)', icon: Download, onClick: () => exportTransactionsCsv(month) },
                { label: 'Excluir todas do mês', icon: Trash2, onClick: () => setDeleteAllDialogOpen(true), danger: true },
              ]}
            />
          )}
          <button onClick={handleOpenCreate}
            className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-md hover:bg-primary/90 transition active:scale-95">
            <Plus className="h-4 w-4" /> Nova transação
          </button>
        </div>
      </div>

      {/* ── MONTH NAV ── */}
      <MonthPicker value={month} onChange={setMonth} className="justify-center" />

      {/* ── SUMMARY PILLS (payment method) ── */}
      {pmSummary.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-hide">
          {pmSummary.map((pm) => {
            const Icon = pm.icon
            const isActive = paymentMethodFilter === pm.value
            return (
              <button key={pm.value}
                onClick={() => setPaymentMethodFilter(isActive ? '' : pm.value)}
                className={`flex-shrink-0 inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition active:scale-95 ${isActive ? `${pm.bg} ${pm.border} ${pm.color} shadow-sm` : 'border-gray-100 bg-white text-gray-600 hover:bg-gray-50'}`}>
                <Icon className="h-3.5 w-3.5" />
                <span>{pm.shortLabel}</span>
                <span className="font-bold">{formatShortCurrency(pm.total)}</span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── INDICATORS PANEL ── */}
      {transactions.length > 0 && (
        <div className="space-y-3">
          {/* Resumo do mês: entradas, saídas e saldo numa faixa só */}
          <div className="grid grid-cols-3 divide-x divide-gray-100 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
            <div className="px-3 py-3 sm:px-5">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500"><span className="h-2 w-2 rounded-full bg-emerald-500" />Entradas</p>
              <p className="mt-1 text-sm font-bold text-emerald-600 tabular sm:text-lg">{formatCurrency(Math.abs(totalRefunds))}</p>
            </div>
            <div className="px-3 py-3 sm:px-5">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500"><span className="h-2 w-2 rounded-full bg-rose-500" />Saídas</p>
              <p className="mt-1 text-sm font-bold text-gray-900 tabular sm:text-lg">{formatCurrency(totalExpenses)}</p>
            </div>
            <div className="px-3 py-3 sm:px-5">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500"><span className="h-2 w-2 rounded-full bg-primary" />Saldo</p>
              <p className={`mt-1 text-sm font-bold tabular sm:text-lg ${total <= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatCurrency(-total)}</p>
            </div>
          </div>
          {uncategorized > 0 && (
            <button onClick={() => setCategoryId(categoryId === '__none__' ? '' : '__none__')}
              className={`flex w-full items-center gap-2 rounded-xl border px-4 py-2.5 text-left text-xs font-medium transition ${categoryId === '__none__' ? 'border-amber-300 bg-amber-100 text-amber-900' : 'border-amber-100 bg-amber-50 text-amber-800 hover:bg-amber-100'}`}>
              <Tag className="h-4 w-4" />
              {uncategorized} {uncategorized === 1 ? 'transação sem categoria' : 'transações sem categoria'} · {categoryId === '__none__' ? 'mostrando só elas (toque para ver todas)' : 'toque para ver'}
            </button>
          )}

          {/* Por categoria */}
          {catSummary.length > 0 && (
            <div className="rounded-2xl border border-gray-100 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between border-b border-gray-50 px-4 py-2.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Por categoria</span>
                {categoryId && <button onClick={() => setCategoryId('')} className="text-[10px] text-primary hover:underline font-medium">Limpar filtro</button>}
              </div>
              <div className="overflow-x-auto">
                <div className="flex gap-0 min-w-max">
                  {catSummary.map((cat, i) => {
                    const pct = rawTotalExpenses > 0 ? Math.min((cat.total / rawTotalExpenses) * 100, 100) : 0
                    const isActive = categoryId === cat.id
                    const COLORS = ['bg-blue-400','bg-violet-400','bg-amber-400','bg-emerald-400','bg-pink-400','bg-cyan-400','bg-orange-400','bg-indigo-400','bg-teal-400','bg-rose-400']
                    const barColor = COLORS[i % COLORS.length]
                    return (
                      <button key={cat.id || 'none'}
                        onClick={() => setCategoryId(isActive ? '' : cat.id)}
                        className={`flex-shrink-0 flex flex-col items-center px-4 py-3 border-r border-gray-50 last:border-r-0 transition min-w-[100px] ${isActive ? 'bg-primary/5' : 'hover:bg-gray-50/70'}`}>
                        {/* Mini bar */}
                        <div className="w-full h-1.5 rounded-full bg-gray-100 mb-2">
                          <div className={`h-full rounded-full ${barColor} transition-all`} style={{ width: `${pct}%` }} />
                        </div>
                        <span className={`text-[11px] font-semibold truncate max-w-[88px] ${isActive ? 'text-primary' : 'text-gray-700'}`}>{cat.name}</span>
                        <span className={`text-[13px] font-bold mt-0.5 ${cat.total < 0 ? 'text-emerald-600' : isActive ? 'text-primary' : 'text-gray-800'}`}>
                          {formatShortCurrency(cat.total)}
                        </span>
                        <span className="text-[9px] text-gray-400 mt-0.5">{cat.count} tx · {pct.toFixed(0)}%</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Por dependente */}
          {depSummary.length > 1 && (
            <div className="rounded-2xl border border-gray-100 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between border-b border-gray-50 px-4 py-2.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Por dependente</span>
                <span className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400 hidden sm:inline">Toque para marcar um ou mais</span>
                  {dependentIds.length > 0 && <button onClick={() => setDependentIds([])} className="text-[10px] text-primary hover:underline font-medium">Limpar filtro</button>}
                </span>
              </div>
              <div className="overflow-x-auto">
                <div className="flex gap-0 min-w-max">
                  {depSummary.map((dep) => {
                    const pct = rawTotalExpenses > 0 ? Math.min((dep.total / rawTotalExpenses) * 100, 100) : 0
                    const isActive = dependentIds.includes(dep.id)
                    return (
                      <button key={dep.id}
                        aria-pressed={isActive}
                        onClick={() => setDependentIds((prev) => isActive ? prev.filter((x) => x !== dep.id) : [...prev, dep.id])}
                        className={`flex-shrink-0 flex flex-col items-center px-4 py-3 border-r border-gray-50 last:border-r-0 transition min-w-[100px] ${isActive ? 'bg-violet-50' : 'hover:bg-gray-50/70'}`}>
                        {/* Avatar */}
                        <div className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold mb-1.5 ${isActive ? 'bg-violet-500 text-white' : 'bg-violet-100 text-violet-600'}`}>
                          {dep.name.slice(0, 2).toUpperCase()}
                        </div>
                        <span className={`text-[11px] font-semibold truncate max-w-[88px] ${isActive ? 'text-violet-700' : 'text-gray-700'}`}>{dep.name}</span>
                        <span className={`text-[13px] font-bold mt-0.5 ${dep.total < 0 ? 'text-emerald-600' : isActive ? 'text-violet-700' : 'text-gray-800'}`}>
                          {formatShortCurrency(dep.total)}
                        </span>
                        <span className="text-[9px] text-gray-400 mt-0.5">{dep.count} tx · {pct.toFixed(0)}%</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── SEARCH + FILTERS ── */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-300" />
          <input type="text" placeholder="Buscar..." value={searchText} onChange={(e) => setSearchText(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-10 pr-3 text-sm placeholder:text-gray-300 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition" />
          {searchText && (
            <button onClick={() => setSearchText('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex rounded-xl border border-gray-200 bg-white p-0.5 shadow-sm" role="group" aria-label="Modo de exibição">
          <button onClick={() => changeView('lista')} aria-pressed={view === 'lista'} title="Lista por dia"
            className={cn('rounded-lg p-2 transition', view === 'lista' ? 'bg-primary/10 text-primary' : 'text-gray-400 hover:text-gray-600')}>
            <List className="h-4 w-4" />
          </button>
          <button onClick={() => changeView('planilha')} aria-pressed={view === 'planilha'} title="Planilha (edição rápida)"
            className={cn('rounded-lg p-2 transition', view === 'planilha' ? 'bg-primary/10 text-primary' : 'text-gray-400 hover:text-gray-600')}>
            <Table2 className="h-4 w-4" />
          </button>
        </div>
        <button onClick={() => setShowFilters(!showFilters)}
          className={`relative rounded-xl border p-2.5 shadow-sm transition active:scale-95 ${showFilters || activeFilterCount > 0 ? 'border-primary/30 bg-primary/5 text-primary' : 'border-gray-200 bg-white text-gray-400 hover:text-gray-600'}`}>
          <Filter className="h-4 w-4" />
          {activeFilterCount > 0 && <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-white">{activeFilterCount}</span>}
        </button>
      </div>

      {/* ── FILTROS ATIVOS (chips) ── */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-gray-400">Mostrando {transactions.length} de {rawTransactions.length}:</span>
          {activeChips.map((c) => (
            <span key={c.key} className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/5 py-1 pl-2.5 pr-1 text-[11px] font-medium text-primary">
              {c.label}
              <button onClick={c.onRemove} aria-label={`Remover filtro ${c.label}`} className="rounded-full p-0.5 hover:bg-primary/10">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {activeChips.length > 1 && (
            <button onClick={clearFilters} className="text-[11px] font-medium text-gray-500 hover:text-primary hover:underline">Limpar tudo</button>
          )}
        </div>
      )}

      {/* ── FILTER PANEL ── */}
      {showFilters && (
        <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Filtros avançados</span>
            {activeFilterCount > 0 && <button onClick={clearFilters} className="text-[11px] text-primary font-medium hover:underline">Limpar</button>}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-gray-400 uppercase">Tipo</label>
              <select value={paymentMethodFilter} onChange={(e) => setPaymentMethodFilter(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary">
                <option value="">Todos</option>
                {PAYMENT_METHODS.map((pm) => <option key={pm.value} value={pm.value}>{pm.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-gray-400 uppercase">Categoria</label>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary">
                <option value="">Todas</option>
                <CategoryOptions categories={categories} />
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-gray-400 uppercase">Dependente</label>
              <DependentMultiSelect dependents={dependents ?? []} value={dependentIds} onChange={setDependentIds} />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-gray-400 uppercase">Conta</label>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary">
                <option value="">Todas</option>
                {(accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ── CONTENT ── */}
      {isLoading ? (
        <PageSkeleton cards={0} rows={8} />
      ) : transactions.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <div className="rounded-2xl bg-gray-100 p-5 mb-4"><CreditCard className="h-10 w-10 text-gray-300" /></div>
          {rawTransactions.length > 0 ? (
            <>
              <p className="text-sm font-semibold text-gray-500">Nenhuma transação com esses filtros</p>
              <button onClick={clearFilters} className="mt-3 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50">Limpar filtros</button>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-gray-500">Nenhuma transação neste mês</p>
              <p className="text-xs text-gray-400 mt-1 max-w-[240px]">Lance um gasto ou receita, ou importe a fatura do cartão.</p>
              <div className="mt-4 flex gap-2">
                <button onClick={handleOpenCreate} className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">Nova transação</button>
                {onGoToImport && <button onClick={onGoToImport} className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50">Importar fatura</button>}
              </div>
            </>
          )}
        </div>
      ) : view === 'lista' ? (
        <TransactionDayList
          transactions={transactions}
          cats={categories ?? []} deps={dependents ?? []} accs={accounts ?? []}
          onOpen={handleOpenEdit} onTogglePaid={togglePaid}
        />
      ) : (
        <>
          {/* DESKTOP TABLE */}
          <div className="hidden md:block rounded-2xl border border-gray-100 bg-white shadow-sm overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/60 border-b border-gray-100">
                  <th className="px-4 py-3 text-left"><SortBtn field="date">Data</SortBtn></th>
                  <th className="px-4 py-3 text-left"><SortBtn field="description">Descrição</SortBtn></th>
                  <th className="px-4 py-3 text-right"><SortBtn field="amount">Valor</SortBtn></th>
                  <th className="px-4 py-3 text-center"><SortBtn field="installment">Parc.</SortBtn></th>
                  <th className="px-4 py-3 text-left"><SortBtn field="category">Categoria</SortBtn></th>
                  <th className="px-4 py-3 text-left"><SortBtn field="dependent">Dependente</SortBtn></th>
                  <th className="px-4 py-3 text-center"><SortBtn field="paymentMethod">Tipo</SortBtn></th>
                  <th className="px-4 py-3 text-left"><span className="font-semibold text-[11px] uppercase tracking-wider text-gray-400">Conta/Cartão</span></th>
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t, i) => (
                  <DeskRow key={t.id} t={t} odd={i % 2 === 1} cats={categories ?? []} deps={dependents ?? []} accs={accounts ?? []}
                    onDesc={saveDesc} onCat={saveCat} onAmt={saveAmt} onPm={savePm} onAcc={saveAcc} onDel={handleOpenDelete} onTogglePaid={togglePaid} />
                ))}
              </tbody>
            </table>
          </div>

          {/* MOBILE CARDS */}
          <div className="space-y-2.5 pb-16 md:hidden">
            {transactions.map((t) => (
              <MobCard key={t.id} t={t} cats={categories ?? []} deps={dependents ?? []} accs={accounts ?? []}
                onDesc={saveDesc} onCat={saveCat} onAmt={saveAmt} onPm={savePm} onAcc={saveAcc} onDel={handleOpenDelete} onTogglePaid={togglePaid} />
            ))}
          </div>
        </>
      )}

      {/* Modals */}
      <TransactionModal open={modalOpen} onClose={handleCloseModal} onSubmit={handleSubmit} categories={categories ?? []} dependents={dependents ?? []} accounts={accounts ?? []} transaction={editingTransaction} />
      <ConfirmDialog open={deleteDialogOpen} title="Excluir transação" message="Esta ação não pode ser desfeita." confirmLabel="Excluir" cancelLabel="Cancelar" onConfirm={handleConfirmDelete} onCancel={() => { setDeleteDialogOpen(false); setTransactionToDelete(null) }} isLoading={deleteMutation.isPending} />
      <ConfirmDialog open={deleteAllDialogOpen} title="Excluir tudo" message={`Excluir todas as ${transactions.length} transações deste mês?`} confirmLabel="Sim, excluir" cancelLabel="Cancelar" onConfirm={handleConfirmDeleteAll} onCancel={() => setDeleteAllDialogOpen(false)} isLoading={deleteAllMutation.isPending} />
    </div>
  )
}

// ===========================================================================
// PAGE WRAPPER — abas: Transações · Importar · Categorias
// ===========================================================================
type TabKey = 'transactions' | 'bills' | 'review' | 'search' | 'budget' | 'recurring' | 'import' | 'categories' | 'rules' | 'dependents'

// Abas agrupadas por assunto, para ficar claro onde está cada coisa
const TAB_GROUPS: { title: string; tabs: { key: TabKey; label: string; icon: typeof ArrowLeftRight }[] }[] = [
  { title: 'Lançamentos', tabs: [
    { key: 'transactions', label: 'Transações', icon: ArrowLeftRight },
    { key: 'bills', label: 'A pagar', icon: CalendarClock },
    { key: 'review', label: 'Revisar', icon: Inbox },
    { key: 'search', label: 'Buscar', icon: Search },
    { key: 'import', label: 'Importar', icon: Upload },
  ] },
  { title: 'Planejamento', tabs: [
    { key: 'budget', label: 'Orçamento', icon: Target },
    { key: 'recurring', label: 'Recorrentes', icon: Repeat },
  ] },
  { title: 'Cadastros', tabs: [
    { key: 'categories', label: 'Categorias', icon: Tag },
    { key: 'rules', label: 'Regras', icon: Sparkles },
    { key: 'dependents', label: 'Dependentes', icon: Users },
  ] },
]

export default function TransactionsPage() {
  const location = useLocation()
  const initialTab = (location.state as { tab?: TabKey } | null)?.tab ?? 'transactions'
  const [tab, setTab] = useState<TabKey>(initialTab)
  // "+" do menu com outra aba aberta: volta para a lista para abrir o formulário
  const openNewSignal = (location.state as { openNew?: number } | null)?.openNew
  useEffect(() => { if (openNewSignal) setTab('transactions') }, [openNewSignal])
  const { data: reviewCount } = useReviewCount()

  return (
    <div className="space-y-5">
      {/* Celular: seletor de seção (cabe tudo sem rolar para o lado) */}
      <div className="md:hidden">
        <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-gray-400" htmlFor="tx-section">Seção</label>
        <select id="tx-section" value={tab} onChange={(e) => setTab(e.target.value as TabKey)}
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold text-gray-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
          {TAB_GROUPS.map((group) => (
            <optgroup key={group.title} label={group.title}>
              {group.tabs.map((t) => <option key={t.key} value={t.key}>{t.label}{t.key === 'review' && reviewCount ? ` (${reviewCount})` : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Computador: abas agrupadas */}
      <div className="hidden md:block -mx-1 overflow-x-auto px-1 scrollbar-hide">
        <div className="flex w-max items-end gap-3">
          {TAB_GROUPS.map((group) => (
            <div key={group.title}>
              <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">{group.title}</p>
              <div className="flex items-center gap-1 rounded-xl border border-gray-100 bg-white p-1 shadow-sm">
                {group.tabs.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    onClick={() => setTab(key)}
                    aria-current={tab === key ? 'page' : undefined}
                    className={cn(
                      'inline-flex flex-shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition',
                      tab === key
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700'
                    )}
                  >
                    <Icon className="h-4 w-4 flex-shrink-0" />
                    {label}
                    {key === 'review' && !!reviewCount && (
                      <span className={cn('rounded-full px-1.5 text-[10px] font-bold', tab === key ? 'bg-white/25' : 'bg-amber-100 text-amber-700')}>{reviewCount}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {tab === 'transactions' && <TransactionsSection onGoToImport={() => setTab('import')} />}
      {tab === 'bills' && <BillsSection />}
      {tab === 'review' && <ReviewSection />}
      {tab === 'rules' && <RulesSection />}
      {tab === 'search' && <SearchSection />}
      {tab === 'budget' && <BudgetsSection />}
      {tab === 'recurring' && <RecurringSection />}
      {tab === 'import' && <ImportSection />}
      {tab === 'categories' && <CategoriesSection />}
      {tab === 'dependents' && <DependentsSection />}
    </div>
  )
}

// ===========================================================================
// DESKTOP ROW
// ===========================================================================
interface RP {
  t: Transaction; odd: boolean
  cats: Category[]; deps: Dependent[]; accs: Account[]
  onDesc: (id: string, v: string, o: string) => void
  onCat: (id: string, v: string, o: string) => void
  onAmt: (id: string, d: string, o: number) => void
  onPm: (id: string, v: string) => void
  onAcc: (id: string, v: string, o: string) => void
  onDel: (t: Transaction) => void
  onTogglePaid: (t: Transaction) => void
}

/** Selo clicável de status: pago (✓) ou a pagar (relógio). */
function PaidToggle({ t, onToggle }: { t: Transaction; onToggle: (t: Transaction) => void }) {
  const receita = t.kind === 'receita'
  const paid = t.paid !== false
  const label = paid ? (receita ? 'Recebido' : 'Pago') : (receita ? 'A receber' : 'A pagar')
  return (
    <button onClick={() => onToggle(t)} title={`${label} — clique para ${paid ? 'voltar para pendente' : 'marcar como pago hoje'}`}
      aria-label={label}
      className={cn('inline-flex items-center rounded-full p-0.5 transition', paid ? 'text-emerald-500 hover:bg-emerald-50' : 'text-amber-500 hover:bg-amber-50')}>
      {paid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
    </button>
  )
}

function DeskRow({ t, odd, cats, deps, accs, onDesc, onCat, onAmt, onPm, onAcc, onDel, onTogglePaid }: RP) {
  const [desc, setDesc] = useState(t.description)
  const [amt, setAmt] = useState(() => (t.amount / 100).toFixed(2).replace('.', ','))
  const pm = getPm((t as any).paymentMethod || 'credito')
  const cardAccs = accs.filter((a) => a.type === 'cartao')
  const otherAccs = accs.filter((a) => a.type !== 'cartao')

  // Ressincroniza o estado local quando o valor vindo do servidor muda
  // (ex.: após refetch/reordenação da lista). Sem isto, a linha pode exibir
  // valores "presos" de outra transação por causa da reutilização de estado.
  const [prevDesc, setPrevDesc] = useState(t.description)
  if (t.description !== prevDesc) {
    setPrevDesc(t.description)
    setDesc(t.description)
  }
  const [prevAmount, setPrevAmount] = useState(t.amount)
  if (t.amount !== prevAmount) {
    setPrevAmount(t.amount)
    setAmt((t.amount / 100).toFixed(2).replace('.', ','))
  }

  return (
    <tr className={`group transition-colors ${odd ? 'bg-gray-50/30' : ''} hover:bg-primary/[0.02]`}>
      <td className="px-4 py-3 text-xs font-medium text-gray-400 whitespace-nowrap">
        <span className="inline-flex items-center gap-1"><PaidToggle t={t} onToggle={onTogglePaid} />{formatDate(t.date)}</span>
      </td>
      <td className="px-4 py-3">
        <input type="text" value={desc} onChange={(e) => setDesc(e.target.value)}
          onBlur={() => onDesc(t.id, desc, t.description)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-[13px] text-gray-800 transition hover:border-gray-200 hover:bg-white focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10" />
      </td>
      <td className="px-4 py-3 text-right">
        <div className="flex flex-col items-end gap-0.5">
          <input type="text" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)}
            onBlur={() => onAmt(t.id, amt, t.amount)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className={`w-[90px] text-right rounded-lg border border-transparent bg-transparent px-2 py-1 text-[13px] font-semibold transition hover:border-gray-200 hover:bg-white focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10 ${outflowAmount(t) < 0 ? 'text-emerald-600' : 'text-gray-800'}`} />
          {outflowAmount(t) < 0 && (
            <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-500 px-1">{t.kind === 'receita' ? 'Receita' : 'Reembolso'}</span>
          )}
        </div>
      </td>
      <td className="px-4 py-3 text-center">
        {t.installmentCurrent && t.installmentTotal
          ? (
            <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              t.installmentCurrent === t.installmentTotal
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-gray-100 text-gray-500'
            }`}>
              {t.installmentCurrent}/{t.installmentTotal}
              {t.installmentCurrent === t.installmentTotal && (
                <span title="Última parcela">✓</span>
              )}
            </span>
          )
          : <span className="text-gray-200">—</span>}
      </td>
      <td className="px-4 py-3">
        <select value={t.categoryId ?? ''} onChange={(e) => onCat(t.id, e.target.value, t.categoryId ?? '')}
          className="cell-select w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-gray-600 transition hover:border-gray-200 hover:bg-white focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10 disabled:opacity-50">
          <option value="">Sem categoria</option>
          <CategoryOptions categories={cats} />
        </select>
      </td>
      <td className="px-4 py-3"><DependentSelector transactionId={t.id} currentDependentId={t.dependentId} dependents={deps} className="cell-select w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-gray-600 transition hover:border-gray-200 hover:bg-white focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10 disabled:opacity-50" /></td>
      <td className="px-4 py-3 text-center">
        <select value={(t as any).paymentMethod || 'credito'} onChange={(e) => onPm(t.id, e.target.value)}
          className={`rounded-full ${pm.bg} border ${pm.border} px-2.5 py-1 text-[10px] font-bold ${pm.color} cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/20 transition`}>
          {PAYMENT_METHODS.map((p) => <option key={p.value} value={p.value}>{p.shortLabel}</option>)}
        </select>
      </td>
      <td className="px-4 py-3">
        <select value={t.accountId ?? ''} onChange={(e) => onAcc(t.id, e.target.value, t.accountId ?? '')}
          className="max-w-[160px] cell-select w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-gray-600 transition hover:border-gray-200 hover:bg-white focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10 disabled:opacity-50">
          <option value="">Nenhuma</option>
          {cardAccs.length > 0 && (
            <optgroup label="Cartões de crédito">
              {cardAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>
          )}
          {otherAccs.length > 0 && (
            <optgroup label="Contas e carteiras">
              {otherAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>
          )}
        </select>
      </td>
      <td className="px-2 py-3">
        <button onClick={() => onDel(t)} aria-label="Excluir transação" title="Excluir" className="rounded-lg p-1.5 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-red-50 hover:text-red-500 transition-all">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  )
}

// ===========================================================================
// MOBILE CARD
// ===========================================================================
type MP = Omit<RP, 'odd'>

function MobCard({ t, cats, deps, accs, onDesc, onCat, onAmt, onPm, onAcc, onDel, onTogglePaid }: MP) {
  const [desc, setDesc] = useState(t.description)
  const [amt, setAmt] = useState(() => (t.amount / 100).toFixed(2).replace('.', ','))
  const pm = getPm((t as any).paymentMethod || 'credito')
  const Icon = pm.icon
  const cardAccs = accs.filter((a) => a.type === 'cartao')
  const otherAccs = accs.filter((a) => a.type !== 'cartao')

  // Ressincroniza o estado local quando o valor vindo do servidor muda
  // (ex.: após refetch/reordenação da lista).
  const [prevDesc, setPrevDesc] = useState(t.description)
  if (t.description !== prevDesc) {
    setPrevDesc(t.description)
    setDesc(t.description)
  }
  const [prevAmount, setPrevAmount] = useState(t.amount)
  if (t.amount !== prevAmount) {
    setPrevAmount(t.amount)
    setAmt((t.amount / 100).toFixed(2).replace('.', ','))
  }

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm active:shadow-none transition-shadow">
      {/* Top */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className={`rounded-lg ${pm.bg} p-1.5`}><Icon className={`h-4 w-4 ${pm.color}`} /></div>
          <div className="flex flex-col">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-400"><PaidToggle t={t} onToggle={onTogglePaid} />{formatDate(t.date)}</span>
            {t.installmentCurrent && t.installmentTotal && (
              <span className={`text-[9px] font-bold ${
                t.installmentCurrent === t.installmentTotal
                  ? 'text-emerald-500'
                  : 'text-gray-300'
              }`}>
                {t.installmentCurrent}/{t.installmentTotal}
                {t.installmentCurrent === t.installmentTotal && ' ✓'}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <div className="flex flex-col items-end gap-0.5">
            <input type="text" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)}
              onBlur={() => onAmt(t.id, amt, t.amount)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className={`w-24 text-right rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-base font-bold transition focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary/20 ${outflowAmount(t) < 0 ? 'text-emerald-600' : 'text-gray-900'}`} />
            {outflowAmount(t) < 0 && (
              <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-500">{t.kind === 'receita' ? 'Receita' : 'Reembolso'}</span>
            )}
          </div>
          <button onClick={() => onDel(t)} aria-label="Excluir transação" className="rounded-lg p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 transition">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Description */}
      <input type="text" value={desc} onChange={(e) => setDesc(e.target.value)}
        onBlur={() => onDesc(t.id, desc, t.description)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="mt-2.5 w-full rounded-xl border border-gray-100 bg-gray-50/50 px-3 py-2 text-sm text-gray-800 placeholder:text-gray-300 transition focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/10" />

      {/* Bottom chips */}
      <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto">
        <select value={t.categoryId ?? ''} onChange={(e) => onCat(t.id, e.target.value, t.categoryId ?? '')}
          className="flex-shrink-0 rounded-lg border border-gray-100 bg-gray-50 px-2 py-1.5 text-[11px] font-medium text-gray-600 focus:outline-none focus:ring-1 focus:ring-primary">
          <option value="">Sem categoria</option>
          <CategoryOptions categories={cats} />
        </select>
        <select value={(t as any).paymentMethod || 'credito'} onChange={(e) => onPm(t.id, e.target.value)}
          className={`flex-shrink-0 rounded-lg border ${pm.border} ${pm.bg} px-2 py-1.5 text-[11px] font-bold ${pm.color} focus:outline-none focus:ring-1 focus:ring-primary`}>
          {PAYMENT_METHODS.map((p) => <option key={p.value} value={p.value}>{p.shortLabel}</option>)}
        </select>
        <select value={t.accountId ?? ''} onChange={(e) => onAcc(t.id, e.target.value, t.accountId ?? '')}
          className="flex-shrink-0 rounded-lg border border-gray-100 bg-gray-50 px-2 py-1.5 text-[11px] font-medium text-gray-600 focus:outline-none focus:ring-1 focus:ring-primary">
          <option value="">Sem conta</option>
          {cardAccs.length > 0 && (
            <optgroup label="Cartões de crédito">
              {cardAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>
          )}
          {otherAccs.length > 0 && (
            <optgroup label="Contas e carteiras">
              {otherAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>
          )}
        </select>
        <div className="flex-1 min-w-0">
          <DependentSelector transactionId={t.id} currentDependentId={t.dependentId} dependents={deps}
            className="w-full rounded-lg border border-violet-100 bg-violet-50 px-2 py-1.5 text-[11px] font-medium text-violet-700 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50" />
        </div>
      </div>
    </div>
  )
}

// ===========================================================================
// Menu "⋯" com ações menos usadas (exportar, excluir tudo)
// ===========================================================================
function MoreMenu({ items }: { items: { label: string; icon: typeof Download; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label="Mais ações" aria-expanded={open} title="Mais ações"
        className="rounded-xl border border-gray-200 bg-white p-2 text-gray-500 hover:bg-gray-50 hover:text-gray-700 transition active:scale-95">
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-lg">
            {items.map(({ label, icon: Icon, onClick, danger }) => (
              <button key={label} role="menuitem" onClick={() => { setOpen(false); onClick() }}
                className={cn('flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition',
                  danger ? 'text-red-600 hover:bg-red-50' : 'text-gray-700 hover:bg-gray-50')}>
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// ===========================================================================
// LISTA POR DIA (estilo app de banco)
// ===========================================================================
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

function isoToday(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dayLabel(iso: string) {
  if (iso === isoToday()) return 'Hoje'
  if (iso === isoToday(-1)) return 'Ontem'
  if (iso === isoToday(1)) return 'Amanhã'
  const [y, m, d] = iso.split('-').map(Number)
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()]
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${d} de ${MONTHS_LONG[m - 1]}`
}

function TransactionDayList({ transactions, cats, deps, accs, onOpen, onTogglePaid }: {
  transactions: Transaction[]; cats: Category[]; deps: Dependent[]; accs: Account[]
  onOpen: (t: Transaction) => void; onTogglePaid: (t: Transaction) => void
}) {
  // Agrupa por dia, do mais recente para o mais antigo
  const groups = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    for (const t of [...transactions].sort((a, b) => b.date.localeCompare(a.date))) {
      const arr = map.get(t.date) ?? []
      arr.push(t)
      map.set(t.date, arr)
    }
    return [...map.entries()]
  }, [transactions])
  const catById = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])
  const depById = useMemo(() => new Map(deps.map((d) => [d.id, d.name])), [deps])
  const accById = useMemo(() => new Map(accs.map((a) => [a.id, a.name])), [accs])

  return (
    <div className="space-y-5 pb-4">
      {groups.map(([date, items]) => {
        const dayTotal = items.reduce((acc, t) => acc + outflowAmount(t), 0)
        return (
          <section key={date}>
            <div className="mb-1.5 flex items-baseline justify-between px-1">
              <h3 className="text-xs font-semibold text-gray-500">{dayLabel(date)}</h3>
              <span className={cn('text-xs font-medium tabular', dayTotal > 0 ? 'text-gray-500' : 'text-emerald-600')}>
                {dayTotal > 0 ? '−' : '+'} {formatCurrency(Math.abs(dayTotal))}
              </span>
            </div>
            <ul className="divide-y divide-gray-50 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
              {items.map((t) => {
                const cat = t.categoryId ? catById.get(t.categoryId) : undefined
                const Icon = categoryIcon(cat?.name)
                const color = categoryColor(cat?.name, cat?.color)
                const out = outflowAmount(t)
                const pending = t.paid === false
                const meta = [
                  cat?.name ?? 'Sem categoria',
                  t.accountId ? accById.get(t.accountId) : null,
                  t.dependentId ? depById.get(t.dependentId) : null,
                ].filter(Boolean).join(' · ')
                return (
                  <li key={t.id}>
                    <div className="group flex items-center gap-3 px-3 py-3 transition hover:bg-gray-50 sm:px-4">
                      <button onClick={() => onOpen(t)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Editar ${t.description}`}>
                        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full" style={{ background: `${color}1f`, color }}>
                          <Icon className="h-[18px] w-[18px]" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-gray-900">{t.description}</span>
                            {t.installmentCurrent && t.installmentTotal && (
                              <span className="flex-shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-500">{t.installmentCurrent}/{t.installmentTotal}</span>
                            )}
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-gray-400">{meta}</span>
                        </span>
                      </button>
                      <span className="flex flex-shrink-0 flex-col items-end gap-0.5">
                        <span className={cn('text-sm font-semibold tabular', out < 0 ? 'text-emerald-600' : 'text-gray-900')}>
                          {out < 0 ? '+ ' : '− '}{formatCurrency(Math.abs(out))}
                        </span>
                        <button onClick={() => onTogglePaid(t)}
                          title={pending ? 'Marcar como pago hoje' : 'Voltar para pendente'}
                          className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition',
                            pending ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'text-gray-400 hover:bg-gray-100')}>
                          {pending
                            ? <><Clock className="h-3 w-3" />{t.kind === 'receita' ? 'A receber' : 'A pagar'}</>
                            : <><CheckCircle2 className="h-3 w-3 text-emerald-500" />{t.kind === 'receita' ? 'Recebido' : 'Pago'}</>}
                        </button>
                      </span>
                      <ChevronRight className="hidden h-4 w-4 flex-shrink-0 text-gray-300 group-hover:text-gray-500 sm:block" />
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
