import { useState, useMemo } from 'react'
import { Cell, Tooltip, Legend, PieChart, Pie, ResponsiveContainer, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'
import { Link, useNavigate } from 'react-router-dom'
import { useDashboard } from '@/hooks/useDashboard'
import { useDependents } from '@/hooks/useDependents'
import MonthPicker from '@/components/MonthPicker'
import { Skeleton } from '@/components/Skeleton'
import { formatBRL } from '@/lib/money'
import DependentMultiSelect, { PERSONAL_ID } from '@/components/DependentMultiSelect'
import { useCategories } from '@/hooks/useCategories'
import { usePortfolioSummary } from '@/hooks/useInvestments'
import { useFinancialHealth } from '@/hooks/useFinancialHealth'
import { useAlerts } from '@/hooks/useAlerts'
import { useSetIncome } from '@/hooks/useMutations'
import { useBills, useReviewCount } from '@/hooks/useBills'
import { CreditCard, Smartphone, Wallet, Banknote, TrendingDown, TrendingUp, DollarSign, SlidersHorizontal, X, ChevronRight, LineChart, PiggyBank, ArrowRight, Activity, Bell } from 'lucide-react'
import type { PortfolioSummary, FinancialHealth, Alert } from '@financeiro/shared'
import { Line, ComposedChart } from 'recharts'

const CATEGORY_COLORS = [
  '#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6',
  '#ec4899', '#06b6d4', '#84cc16', '#f97316', '#6366f1',
]

const PAYMENT_METHOD_LABELS: Record<string, { label: string; icon: typeof CreditCard; color: string }> = {
  credito: { label: 'Cartão de Crédito', icon: CreditCard, color: '#3b82f6' },
  pix: { label: 'Pix', icon: Smartphone, color: '#10b981' },
  debito: { label: 'Débito', icon: Wallet, color: '#8b5cf6' },
  dinheiro: { label: 'Dinheiro', icon: Banknote, color: '#f59e0b' },
  outros: { label: 'Outros', icon: Wallet, color: '#6b7280' },
}

function getCurrentMonth(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

function formatCurrency(cents: number): string {
  return formatBRL(cents)
}

function formatMonthLabel(month: string): string {
  const [year, m] = month.split('-')
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
  return `${months[parseInt(m, 10) - 1]} ${year}`
}

export default function DashboardPage() {
  const navigate = useNavigate()
  const [month, setMonth] = useState(getCurrentMonth)
  const [catDependentIds, setCatDependentIds] = useState<string[]>([])
  const [catPaymentMethod, setCatPaymentMethod] = useState('')
  const { data: dashboard, isLoading, isError, refetch } = useDashboard({
    month,
    dependentId: catDependentIds.length > 0
      ? catDependentIds.map((id) => (id === PERSONAL_ID ? 'none' : id)).join(',')
      : undefined,
    paymentMethod: catPaymentMethod || undefined,
  })
  const { data: dependents } = useDependents()
  const { data: categories } = useCategories()
  const { data: portfolio } = usePortfolioSummary()
  const { data: health } = useFinancialHealth()
  const { data: alerts } = useAlerts()

  const categoryColorMap = useMemo(() => {
    const map = new Map<string, string>()
    if (categories) for (const c of categories) if (c.color) map.set(c.id, c.color)
    return map
  }, [categories])

  // Valores seguros contra null vindos da API
  const incomeAmount = dashboard?.incomeAmount ?? 0
  const transactionIncome = dashboard?.transactionIncome ?? 0
  const balance = dashboard?.balance ?? 0

  const hasNoData =
    dashboard &&
    dashboard.totalExpenses === 0 &&
    transactionIncome === 0

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Painel</h1>
          <p className="text-sm text-gray-500">Como está o seu mês</p>
        </div>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {isLoading && (
        <div className="space-y-4" aria-busy="true" aria-label="Carregando">
          <Skeleton className="h-44 w-full rounded-3xl" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-64 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        </div>
      )}

      {isError && !isLoading && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>Não foi possível carregar o painel. Verifique sua conexão e tente novamente.</span>
          <button
            onClick={() => refetch()}
            className="ml-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-100 transition"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {hasNoData && !isLoading && !isError && (
        <div className="rounded-xl border border-dashed border-gray-200 bg-white px-6 py-8 text-center">
          <p className="text-sm font-semibold text-gray-700">Nada lançado neste mês ainda</p>
          <p className="mt-1 text-xs text-gray-500">Comece lançando um gasto, importando uma fatura ou informando sua renda mensal no cartão "Receitas".</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="/transactions" className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">Lançar transação</Link>
            <Link to="/import" className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50">Importar fatura</Link>
          </div>
        </div>
      )}


      {dashboard && !isLoading && (
        <>
          {/* Destaque do mês: saldo, receitas x despesas */}
          <HeroCard
            balance={balance}
            income={transactionIncome}
            expenses={dashboard.totalExpenses}
            personal={dashboard.totalUserExpenses}
            incomeAmount={incomeAmount}
            month={month}
          />

          {/* Pendências e alertas, compactos */}
          <PendingStrip />
          <AlertsBanner alerts={alerts} />

          {/* Saúde financeira e projeção */}
          <FinancialHealthSection health={health} />

          {/* Resumo de investimentos */}
          <InvestmentsOverview portfolio={portfolio} />

          {/* Charts row */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            {/* Gastos — Distribuição por categoria */}
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-gray-900">Gastos por categoria</h2>
                  <p className="text-[11px] text-gray-400">Clique numa categoria para ver as transações</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" />
                  {/* Filtro por dependente */}
                  <DependentMultiSelect
                    dependents={dependents ?? []}
                    value={catDependentIds}
                    onChange={setCatDependentIds}
                    className="w-44"
                    buttonClassName="py-1.5"
                  />
                  {/* Filtro por forma de pagamento */}
                  <select
                    value={catPaymentMethod}
                    onChange={(e) => setCatPaymentMethod(e.target.value)}
                    className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-600 focus:outline-none focus:ring-1 focus:ring-primary"
                    aria-label="Filtrar por forma de pagamento"
                  >
                    <option value="">Todas as formas</option>
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([value, { label }]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
              </div>
              {(dashboard.expensesByCategory ?? []).length === 0 ? (
                <p className="text-gray-500 text-sm">Nenhum dado disponível.</p>
              ) : (
                <>
                <CategoryDonut
                  items={dashboard.expensesByCategory ?? []}
                  total={(dashboard.expensesByCategory ?? []).reduce((acc, c) => acc + c.amount, 0)}
                  colorFor={(id, i) => categoryColorMap.get(id ?? '') ?? CATEGORY_COLORS[i % CATEGORY_COLORS.length]}
                />
                <CategoryBars
                  items={dashboard.expensesByCategory ?? []}
                  colorFor={(id, i) => categoryColorMap.get(id ?? '') ?? CATEGORY_COLORS[i % CATEGORY_COLORS.length]}
                  onSelect={(categoryId) => navigate('/transactions', { state: { month, categoryId, dependentIds: catDependentIds, paymentMethod: catPaymentMethod } })}
                />
                </>
              )}
            </div>

            {/* Barra — Gastos por forma de pagamento */}
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-base font-semibold text-gray-900 mb-4">Por forma de pagamento</h2>
              {(dashboard.expensesByPaymentMethod ?? []).length === 0 ? (
                <p className="text-gray-500 text-sm">Nenhum dado disponível.</p>
              ) : (
                <ul className="space-y-3">
                  {[...(dashboard.expensesByPaymentMethod ?? [])].sort((x, y) => y.amount - x.amount).map((pm) => {
                    const info = PAYMENT_METHOD_LABELS[pm.paymentMethod] ?? PAYMENT_METHOD_LABELS.outros
                    const Icon = info.icon
                    const totalPm = (dashboard.expensesByPaymentMethod ?? []).reduce((acc, x) => acc + x.amount, 0)
                    const pct = totalPm > 0 ? (pm.amount / totalPm) * 100 : 0
                    return (
                      <li key={pm.paymentMethod}>
                        <button onClick={() => navigate('/transactions', { state: { month, paymentMethod: pm.paymentMethod } })}
                          className="group flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left transition hover:bg-gray-50">
                          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full" style={{ background: `${info.color}1a`, color: info.color }}>
                            <Icon className="h-5 w-5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2 text-sm">
                              <span className="font-medium text-gray-700">{info.label}</span>
                              <span className="font-semibold text-gray-900 tabular">{formatCurrency(pm.amount)}</span>
                            </span>
                            <span className="mt-1.5 block h-1.5 w-full rounded-full bg-gray-100">
                              <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: info.color }} />
                            </span>
                          </span>
                          <span className="w-9 text-right text-xs text-gray-400">{pct.toFixed(0)}%</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Gastos por dependente */}
          {(dashboard.expensesByDependent ?? []).length > 0 && (
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-base font-semibold text-gray-900">Gastos por dependente</h2>
              <p className="mb-4 text-[11px] text-gray-400">Clique para ver as transações de cada um</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <button
                  onClick={() => navigate('/transactions', { state: { month, dependentIds: [PERSONAL_ID] } })}
                  className="group flex items-center justify-between rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-left transition hover:border-violet-200 hover:bg-violet-50"
                >
                  <span className="text-sm font-medium text-gray-700">Pessoal</span>
                  <span className="flex items-center gap-1 text-sm font-bold text-gray-900">{formatCurrency(dashboard.totalUserExpenses)}<ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-violet-500" /></span>
                </button>
                {(dashboard.expensesByDependent ?? []).map((dep) => (
                  <button
                    key={dep.dependentId}
                    onClick={() => navigate('/transactions', { state: { month, dependentIds: [dep.dependentId] } })}
                    className="group flex items-center justify-between rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-left transition hover:border-violet-200 hover:bg-violet-50"
                  >
                    <span className="text-sm font-medium text-gray-700">{dep.dependentName}</span>
                    <span className="flex items-center gap-1 text-sm font-bold text-gray-900">{formatCurrency(dep.amount)}<ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-violet-500" /></span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <TelegramTip />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Banner de alertas
// ---------------------------------------------------------------------------

function AlertsBanner({ alerts }: { alerts?: Alert[] }) {
  const [expanded, setExpanded] = useState(false)
  if (!alerts || alerts.length === 0) return null

  const dot = (sev: Alert['severity']) =>
    sev === 'danger' ? 'bg-red-500' : sev === 'warning' ? 'bg-amber-500' : 'bg-blue-500'
  const worst = alerts.some((a) => a.severity === 'danger') ? 'danger' : alerts.some((a) => a.severity === 'warning') ? 'warning' : 'info'
  const box = worst === 'danger' ? 'border-red-100 bg-red-50/60' : worst === 'warning' ? 'border-amber-100 bg-amber-50/60' : 'border-blue-100 bg-blue-50/60'
  const shown = expanded ? alerts : alerts.slice(0, 1)

  return (
    <div className={`rounded-2xl border px-4 py-3 ${box}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
          <Bell className="h-4 w-4" /> {alerts.length} {alerts.length === 1 ? 'alerta' : 'alertas'}
        </span>
        {alerts.length > 1 && (
          <button onClick={() => setExpanded((e) => !e)} className="text-[11px] font-medium text-gray-500 hover:text-gray-800">
            {expanded ? 'Mostrar menos' : `Ver todos (${alerts.length})`}
          </button>
        )}
      </div>
      <ul className="mt-1.5 space-y-1">
        {shown.map((a, i) => (
          <li key={i} className="flex items-start gap-2 text-sm text-gray-700">
            <span className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${dot(a.severity)}`} />
            <span>{a.message}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Saúde financeira + projeção
// ---------------------------------------------------------------------------

function FinancialHealthSection({ health }: { health?: FinancialHealth }) {
  if (!health || health.monthsAnalyzed === 0) return null

  const savingsColor = health.savingsRate >= 20 ? 'text-emerald-600' : health.savingsRate >= 0 ? 'text-amber-600' : 'text-red-600'
  const chartData = health.projection.map((p) => ({
    name: formatMonthLabel(p.month),
    Saldo: p.projectedBalance / 100,
    Acumulado: p.accumulated / 100,
  }))

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center gap-2">
        <div className="rounded-lg bg-indigo-50 p-2">
          <Activity className="h-5 w-5 text-indigo-500" />
        </div>
        <h2 className="text-base font-semibold text-gray-900">Saúde financeira</h2>
      </div>

      {/* Indicadores */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
          <p className="text-[11px] font-medium text-gray-500">Taxa de poupança</p>
          <p className={`mt-1 text-lg font-bold ${savingsColor}`}>{health.savingsRate.toFixed(0)}%</p>
          <p className="text-[10px] text-gray-400">da renda do mês</p>
        </div>
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
          <p className="text-[11px] font-medium text-gray-500">Gasto médio/mês</p>
          <p className="mt-1 text-lg font-bold text-gray-900">{formatCurrency(health.avgMonthlyExpenses)}</p>
          <p className="text-[10px] text-gray-400">últimos {health.monthsAnalyzed} meses</p>
        </div>
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
          <p className="text-[11px] font-medium text-gray-500">Sobra média/mês</p>
          <p className={`mt-1 text-lg font-bold ${health.avgMonthlyBalance >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
            {formatCurrency(health.avgMonthlyBalance)}
          </p>
          <p className="text-[10px] text-gray-400">renda − gastos</p>
        </div>
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
          <p className="text-[11px] font-medium text-gray-500">Metas</p>
          <p className="mt-1 text-lg font-bold text-gray-900">
            {health.totalGoalsTarget > 0 ? `${Math.round((health.totalGoalsSaved / health.totalGoalsTarget) * 100)}%` : '—'}
          </p>
          <p className="text-[10px] text-gray-400">{formatCurrency(health.totalGoalsSaved)} guardados</p>
        </div>
      </div>

      {/* Projeção */}
      {chartData.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-medium text-gray-500">Projeção dos próximos meses</p>
          <ResponsiveContainer width="100%" height={220}>
            <ComposedChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `R$${v}`} />
              <Tooltip formatter={(value: number) => [`R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, '']} />
              <Legend />
              <Bar dataKey="Saldo" radius={[4, 4, 0, 0]} fill="#6366f1" />
              <Line type="monotone" dataKey="Acumulado" stroke="#10b981" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
          <p className="mt-1 text-[10px] text-gray-400">
            Estimativa com base nas recorrências e na média de gastos. Valores reais podem variar.
          </p>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Investments overview (resumo geral da carteira)
// ---------------------------------------------------------------------------

function InvestmentsOverview({ portfolio }: { portfolio?: PortfolioSummary }) {
  // Enquanto carrega ou sem carteira cadastrada, não mostra nada
  if (!portfolio || portfolio.totalInvested === 0) return null

  const profit = portfolio.totalProfitLoss
  const isPositive = profit >= 0

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-indigo-50 p-2">
            <LineChart className="h-5 w-5 text-indigo-500" />
          </div>
          <h2 className="text-base font-semibold text-gray-900">Investimentos</h2>
        </div>
        <Link
          to="/investments"
          className="flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline"
        >
          Ver carteira
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Total investido */}
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-4">
          <div className="flex items-center gap-1.5 text-gray-500">
            <Wallet className="h-4 w-4" />
            <span className="text-xs font-medium">Total investido</span>
          </div>
          <p className="mt-2 text-xl font-bold text-gray-900">{formatCurrency(portfolio.totalInvested)}</p>
        </div>

        {/* Valor atual */}
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-4">
          <div className="flex items-center gap-1.5 text-gray-500">
            <DollarSign className="h-4 w-4" />
            <span className="text-xs font-medium">Valor atual</span>
          </div>
          <p className="mt-2 text-xl font-bold text-gray-900">{formatCurrency(portfolio.totalCurrent)}</p>
        </div>

        {/* Lucro / prejuízo */}
        <div className={`rounded-lg border p-4 ${isPositive ? 'border-emerald-100 bg-emerald-50' : 'border-red-100 bg-red-50'}`}>
          <div className={`flex items-center gap-1.5 ${isPositive ? 'text-emerald-600' : 'text-red-600'}`}>
            {isPositive ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
            <span className="text-xs font-medium">Rentabilidade</span>
          </div>
          <p className={`mt-2 text-xl font-bold ${isPositive ? 'text-emerald-600' : 'text-red-600'}`}>
            {isPositive ? '+' : ''}{formatCurrency(profit)}
          </p>
          <p className={`mt-0.5 text-xs font-medium ${isPositive ? 'text-emerald-500' : 'text-red-500'}`}>
            {isPositive ? '+' : ''}{portfolio.totalProfitLossPct.toFixed(2)}%
          </p>
        </div>

        {/* Distribuição RV x RF */}
        <div className="rounded-lg border border-gray-100 bg-gray-50 p-4">
          <div className="flex items-center gap-1.5 text-gray-500">
            <PiggyBank className="h-4 w-4" />
            <span className="text-xs font-medium">Distribuição</span>
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-600">Renda variável</span>
              <span className="text-xs font-semibold text-gray-900">{formatCurrency(portfolio.rendaVariavelTotal)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-600">Renda fixa</span>
              <span className="text-xs font-semibold text-gray-900">{formatCurrency(portfolio.rendaFixaTotal)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Inline editable income card
// ---------------------------------------------------------------------------

function HeroCard({ balance, income, expenses, personal, incomeAmount, month }: {
  balance: number; income: number; expenses: number; personal: number; incomeAmount: number; month: string
}) {
  const [editing, setEditing] = useState(false)
  const [display, setDisplay] = useState('')
  const setIncomeMutation = useSetIncome()

  const startEdit = () => {
    setDisplay(incomeAmount > 0 ? (incomeAmount / 100).toFixed(2).replace('.', ',') : '')
    setEditing(true)
  }
  const handleSave = () => {
    setEditing(false)
    const cleaned = display.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.')
    const num = Number(cleaned)
    if (isNaN(num) || num <= 0) return
    const cents = Math.round(num * 100)
    if (cents === incomeAmount) return
    setIncomeMutation.mutate({ month, payload: { amount: cents } })
  }

  // Quanto das receitas já foi gasto (barra de progresso)
  const spentPct = income > 0 ? Math.min((expenses / income) * 100, 100) : expenses > 0 ? 100 : 0
  const over = income > 0 && expenses > income

  return (
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 p-5 text-white shadow-xl shadow-indigo-500/20 sm:p-7">
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
      <div className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-white/5" />

      <div className="relative grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-end">
        <div>
          <p className="text-sm font-medium text-white/70">Saldo do mês</p>
          <p className="mt-1 text-4xl font-bold tracking-tight tabular sm:text-5xl">{formatCurrency(balance)}</p>
          <p className="mt-2 text-xs text-white/70">
            {balance >= 0 ? 'Sobrou dinheiro até agora 🎉' : 'Você gastou mais do que recebeu neste mês'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
            <span className="flex items-center gap-1.5 text-xs font-medium text-white/80">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-400/25"><TrendingUp className="h-3.5 w-3.5 text-emerald-200" /></span>
              Receitas
            </span>
            <p className="mt-1.5 text-lg font-bold tabular">{formatCurrency(income)}</p>
          </div>
          <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
            <span className="flex items-center gap-1.5 text-xs font-medium text-white/80">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-400/25"><TrendingDown className="h-3.5 w-3.5 text-rose-200" /></span>
              Despesas
            </span>
            <p className="mt-1.5 text-lg font-bold tabular">{formatCurrency(expenses)}</p>
          </div>
        </div>
      </div>

      <div className="relative mt-5">
        <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
          <div className={`h-full rounded-full ${over ? 'bg-rose-300' : 'bg-emerald-300'}`} style={{ width: `${spentPct}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/75">
          <span>
            {income > 0 ? `Gastou ${Math.round((expenses / income) * 100)}% das receitas` : 'Nenhuma receita lançada neste mês'}
            {' · '}Pessoal: {formatCurrency(personal)}
          </span>
          {editing ? (
            <span className="flex items-center gap-1">
              Renda mensal R$
              <input
                autoFocus
                type="text"
                inputMode="decimal"
                value={display}
                onChange={(e) => setDisplay(e.target.value)}
                onBlur={handleSave}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false) }}
                className="w-24 rounded-md border border-white/30 bg-white/15 px-1.5 py-0.5 text-xs text-white placeholder:text-white/50 focus:outline-none"
                aria-label="Valor da renda mensal"
              />
            </span>
          ) : (
            <button onClick={startEdit} className="rounded-full bg-white/10 px-2.5 py-1 font-medium text-white/90 hover:bg-white/20">
              {incomeAmount > 0 ? <>Renda mensal {formatCurrency(incomeAmount)} · editar</> : <>+ Informar renda mensal</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dica do Telegram — pode ser fechada (fica salvo no navegador)
// ---------------------------------------------------------------------------

const TELEGRAM_TIP_KEY = 'dashboard_telegram_tip_hidden'

function TelegramTip() {
  const [hidden, setHidden] = useState(() => localStorage.getItem(TELEGRAM_TIP_KEY) === '1')
  function setHiddenPersist(v: boolean) {
    setHidden(v)
    if (v) localStorage.setItem(TELEGRAM_TIP_KEY, '1')
    else localStorage.removeItem(TELEGRAM_TIP_KEY)
  }
  if (hidden) {
    return (
      <button onClick={() => setHiddenPersist(false)} className="text-[11px] font-medium text-blue-600 hover:underline">
        Como lançar gastos pelo Telegram?
      </button>
    )
  }
  return (
    <div className="relative">
      <button
        onClick={() => setHiddenPersist(true)}
        aria-label="Fechar dica do Telegram"
        title="Fechar"
        className="absolute right-3 top-3 z-[1] rounded-lg p-1 text-gray-400 hover:bg-white hover:text-gray-600"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-cyan-50 p-5 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-blue-500 p-3 shadow-md">
            <svg className="h-6 w-6 text-white" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/>
            </svg>
          </div>
          <div className="flex-1">
            <h3 className="text-sm font-bold text-gray-800">Lance gastos pelo Telegram!</h3>
            <p className="mt-1 text-xs text-gray-600 leading-relaxed">
              Envie mensagens para o bot e lance transações sem abrir o app.
            </p>
            <div className="mt-3 space-y-1.5">
              <p className="text-[11px] text-gray-500"><span className="font-semibold text-gray-700">1.</span> Abra o bot: <a href="https://t.me/Riiquinho_bot" target="_blank" rel="noopener noreferrer" className="font-mono bg-white px-1.5 py-0.5 rounded text-blue-600 text-[10px] hover:underline">@Riiquinho_bot</a></p>
              <p className="text-[11px] text-gray-500"><span className="font-semibold text-gray-700">2.</span> Vincule: <span className="font-mono bg-white px-1.5 py-0.5 rounded text-[10px]">/vincular seuusuario suasenha</span></p>
              <p className="text-[11px] text-gray-500"><span className="font-semibold text-gray-700">3.</span> Lance: <span className="font-mono bg-white px-1.5 py-0.5 rounded text-[10px]">150,50 ifood</span> ou <span className="font-mono bg-white px-1.5 py-0.5 rounded text-[10px]">pix 800 aluguel</span></p>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="inline-block rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500">💳 credito (padrão)</span>
              <span className="inline-block rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500">📱 pix</span>
              <span className="inline-block rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500">👛 deb</span>
              <span className="inline-block rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500">💵 din</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Gastos por categoria — barras ordenadas, clicáveis
// ---------------------------------------------------------------------------

function CategoryBars({ items, colorFor, onSelect }: {
  items: { categoryId: string | null; categoryName: string; amount: number; percentage: number; children?: { categoryId: string; categoryName: string; amount: number }[] }[]
  colorFor: (categoryId: string | null, index: number) => string
  onSelect: (categoryId: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const sorted = [...items].sort((a, b) => b.amount - a.amount)
  const max = sorted[0]?.amount ?? 0
  const visible = showAll ? sorted : sorted.slice(0, 6)
  return (
    <>
    <ul className="space-y-1">
      {visible.map((c, i) => (
        <li key={c.categoryId ?? i}>
          <button
            onClick={() => c.categoryId && onSelect(c.categoryId)}
            className="group w-full rounded-lg px-2 py-1.5 text-left transition hover:bg-gray-50"
          >
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: colorFor(c.categoryId, i) }} />
                <span className="truncate font-medium text-gray-700">{c.categoryName}</span>
              </span>
              <span className="flex flex-shrink-0 items-center gap-2">
                <span className="text-gray-400">{(c.percentage ?? 0).toFixed(0)}%</span>
                <span className="font-semibold text-gray-900">{formatCurrency(c.amount)}</span>
                <ChevronRight className="h-3.5 w-3.5 text-gray-300 group-hover:text-primary" />
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-full bg-gray-100">
              <div className="h-full rounded-full" style={{ width: `${max > 0 ? (c.amount / max) * 100 : 0}%`, background: colorFor(c.categoryId, i) }} />
            </div>
          </button>
          {c.children && c.children.length > 0 && (
            <div className="pl-6">
              <button
                onClick={() => setOpen(open === c.categoryId ? null : c.categoryId)}
                className="text-[11px] text-gray-400 hover:text-primary"
              >
                {open === c.categoryId ? 'Ocultar subcategorias' : `Ver ${c.children.length} subcategoria(s)`}
              </button>
              {open === c.categoryId && (
                <ul className="mt-1 space-y-0.5">
                  {c.children.map((ch) => (
                    <li key={ch.categoryId}>
                      <button onClick={() => onSelect(ch.categoryId)} className="flex w-full items-center justify-between rounded px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-50">
                        <span>↳ {ch.categoryName}</span>
                        <span className="font-medium text-gray-800">{formatCurrency(ch.amount)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
    {sorted.length > 6 && (
      <button onClick={() => setShowAll((v) => !v)} className="mt-2 w-full rounded-lg py-1.5 text-xs font-medium text-primary hover:bg-primary/5">
        {showAll ? 'Mostrar menos' : `Ver todas as ${sorted.length} categorias`}
      </button>
    )}
    </>
  )
}

/** Rosca com o total gasto no meio. */
function CategoryDonut({ items, total, colorFor }: {
  items: { categoryId: string | null; categoryName: string; amount: number }[]
  total: number
  colorFor: (categoryId: string | null, index: number) => string
}) {
  const sorted = [...items].sort((a, b) => b.amount - a.amount)
  return (
    <div className="relative mx-auto mb-4 h-48 w-48">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={sorted} dataKey="amount" nameKey="categoryName" innerRadius="68%" outerRadius="100%" paddingAngle={2} stroke="none" isAnimationActive={false}>
            {sorted.map((c, i) => <Cell key={c.categoryId ?? i} fill={colorFor(c.categoryId, i)} />)}
          </Pie>
          <Tooltip formatter={(v: number) => [formatCurrency(v), 'Gasto']} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[11px] text-gray-400">Total gasto</span>
        <span className="text-lg font-bold text-gray-900 tabular">{formatCurrency(total)}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Faixa "A pagar / Para revisar" — atalho para as pendências do dia a dia
// ---------------------------------------------------------------------------
function PendingStrip() {
  const navigate = useNavigate()
  const { data: bills } = useBills(7)
  const { data: reviewCount } = useReviewCount()
  if (!bills) return null

  const overdueInvoices = bills.invoices.filter((i) => i.dueDate < bills.today)
  const upcomingInvoices = bills.invoices.filter((i) => i.dueDate >= bills.today)
  const overdueCount = bills.overdue.filter((t) => t.kind === 'despesa').length + overdueInvoices.length
  const overdueTotal = bills.totals.overduePay + overdueInvoices.reduce((s, i) => s + i.remaining, 0)
  const upcomingCount = bills.upcoming.filter((t) => t.kind === 'despesa').length + upcomingInvoices.length
  const upcomingTotal = bills.totals.upcomingPay + upcomingInvoices.reduce((s, i) => s + i.remaining, 0)
  const receive = bills.totals.overdueReceive + bills.totals.upcomingReceive

  if (overdueCount === 0 && upcomingCount === 0 && receive === 0 && !reviewCount) return null

  return (
    <div className="flex flex-wrap items-stretch gap-2">
      {(overdueCount > 0 || upcomingCount > 0 || receive > 0) && (
        <button onClick={() => navigate('/transactions', { state: { tab: 'bills' } })}
          className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-white px-4 py-3 text-left shadow-sm transition hover:bg-gray-50">
          <span className="text-sm font-semibold text-gray-800">A pagar</span>
          {overdueCount > 0 && (
            <span className="text-xs font-semibold text-red-600">{overdueCount} vencida{overdueCount === 1 ? '' : 's'} · {formatCurrency(overdueTotal)}</span>
          )}
          {upcomingCount > 0 && (
            <span className="text-xs text-gray-600">{upcomingCount} nos próximos 7 dias · {formatCurrency(upcomingTotal)}</span>
          )}
          {receive > 0 && <span className="text-xs text-emerald-600">A receber {formatCurrency(receive)}</span>}
          <ChevronRight className="ml-auto h-4 w-4 text-gray-300" />
        </button>
      )}
      {!!reviewCount && (
        <button onClick={() => navigate('/transactions', { state: { tab: 'review' } })}
          className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-xs font-semibold text-amber-800 shadow-sm transition hover:bg-amber-100">
          {reviewCount} para revisar <ChevronRight className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
