import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import {
  useAccounts, useCreateAccount, useUpdateAccount, useDeleteAccount, useAccountsSummary, useAccountsOverview,
} from '@/hooks/useAccounts'
import { useInvoices } from '@/hooks/useBills'
import { PayInvoiceModal } from '@/components/PayModals'
import { useDependents } from '@/hooks/useDependents'
import { useInvestments, usePortfolioSummary, useUpdateRvInvestment } from '@/hooks/useInvestments'
import type { AccountSummary, Investment } from '@financeiro/shared'
import type { Account, CreateAccountPayload, InvoiceStatus } from '@financeiro/shared'
import AccountModal, { ACCOUNT_TYPES } from '@/components/AccountModal'
import AccountSelect from '@/components/AccountSelect'
import TransferModal from '@/components/TransferModal'
import ConfirmDialog from '@/components/ConfirmDialog'
import { cn } from '@/lib/utils'
import {
  Wallet as WalletIcon, CreditCard as CreditCardIcon, Plus, Trash2, Pencil, Receipt, ChevronLeft, ChevronRight,
  Archive, ArchiveRestore, LayoutGrid, Landmark, TrendingUp, ExternalLink, ArrowLeftRight,
} from 'lucide-react'

function typeInfo(type: string) {
  return ACCOUNT_TYPES.find((t) => t.value === type) ?? ACCOUNT_TYPES[0]
}

function formatCurrency(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}


function monthLabel(ym: string): string {
  const [y, m] = ym.split('-')
  const names = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
  return `${names[parseInt(m, 10) - 1]} ${y}`
}

type TabKey = 'overview' | 'contas' | 'cartoes' | 'investimentos' | 'arquivadas'

// Agrupa tipos de conta nas abas
const TAB_TYPES: Record<Exclude<TabKey, 'overview' | 'arquivadas'>, string[]> = {
  contas: ['corrente', 'poupanca', 'carteira', 'outro'],
  cartoes: ['cartao'],
  investimentos: ['investimento'],
}

export default function AccountsPage() {
  const { data: accounts, isLoading } = useAccounts()
  const { data: dependents } = useDependents()
  const { data: summaryList } = useAccountsSummary()
  const { data: overview } = useAccountsOverview()
  const { data: investments = [] } = useInvestments()
  const { data: portfolio } = usePortfolioSummary()
  const createAccount = useCreateAccount()
  const updateAccount = useUpdateAccount()
  const deleteAccount = useDeleteAccount()
  const updateRvInvestment = useUpdateRvInvestment()

  const [tab, setTab] = useState<TabKey>('overview')
  const [modalOpen, setModalOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)
  const [newCardParentId, setNewCardParentId] = useState<string | null>(null)
  const [selectedOrphanAccounts, setSelectedOrphanAccounts] = useState<Record<string, string>>({})
  const [toDelete, setToDelete] = useState<Account | null>(null)

  const all = useMemo(() => accounts ?? [], [accounts])
  const active = useMemo(() => all.filter((a) => !a.archived), [all])
  const archived = useMemo(() => all.filter((a) => a.archived), [all])
  const summaryById = useMemo(
    () => new Map((summaryList ?? []).map((s) => [s.accountId, s])),
    [summaryList],
  )
  const totalInvested = overview?.totalInvested ?? portfolio?.totalInvested ?? 0
  const cartoes = useMemo(() => active.filter((a) => a.type === 'cartao'), [active])

  const fallbackSaldoContas = useMemo(
    () => active.filter((a) => TAB_TYPES.contas.includes(a.type)).reduce((s, a) => s + a.currentBalance, 0),
    [active],
  )
  const fallbackTotalUsoCartoes = useMemo(
    () => cartoes.reduce((sum, account) => sum + (summaryById.get(account.id)?.cardUsageCurrent ?? 0), 0),
    [cartoes, summaryById],
  )
  const fallbackLimiteTotal = useMemo(
    () => cartoes.reduce((sum, account) => sum + (account.creditLimit ?? 0), 0),
    [cartoes],
  )

  const saldoContas = overview?.operationalBalance ?? fallbackSaldoContas
  const totalUsoCartoes = overview?.cards.totalUsage ?? fallbackTotalUsoCartoes
  const limiteTotal = overview?.cards.totalLimit ?? fallbackLimiteTotal

  // Patrimônio exibido = saldo das contas operacionais + total investido real,
  // incluindo investimentos sem conta vinculada.
  const patrimonio = overview?.patrimonio ?? (saldoContas + totalInvested)

  const counts = overview?.counts ? {
    contas: overview.counts.operational,
    cartoes: overview.counts.cartoes,
    investimentos: overview.counts.investimentos,
    arquivadas: overview.counts.archived,
  } : {
    contas: active.filter((a) => TAB_TYPES.contas.includes(a.type)).length,
    cartoes: cartoes.length,
    investimentos: active.filter((a) => a.type === 'investimento').length,
    arquivadas: archived.length,
  }

  const TABS: { key: TabKey; label: string; icon: typeof WalletIcon; count?: number }[] = [
    { key: 'overview', label: 'Visão geral', icon: LayoutGrid },
    { key: 'contas', label: 'Contas', icon: Landmark, count: counts.contas },
    { key: 'cartoes', label: 'Cartões', icon: CreditCardIcon, count: counts.cartoes },
    { key: 'investimentos', label: 'Investimentos', icon: TrendingUp, count: counts.investimentos },
    ...(counts.arquivadas > 0 ? [{ key: 'arquivadas' as TabKey, label: 'Arquivadas', icon: Archive, count: counts.arquivadas }] : []),
  ]

  function openCreate() { setEditing(null); setNewCardParentId(null); setModalOpen(true) }
  function openCreateCard(parentAccount: Account) { setEditing(null); setNewCardParentId(parentAccount.id); setModalOpen(true) }
  function openEdit(acc: Account) { setEditing(acc); setNewCardParentId(null); setModalOpen(true) }

  async function handleSubmit(payload: CreateAccountPayload) {
    if (editing) await updateAccount.mutateAsync({ id: editing.id, payload })
    else await createAccount.mutateAsync(payload)
  }

  async function handleLinkInvestment(investmentId: string, accountId: string) {
    if (!accountId) return
    await updateRvInvestment.mutateAsync({ id: investmentId, payload: { accountId } })
  }

  // Lista exibida conforme a aba
  const visibleAccounts = useMemo(() => {
    if (tab === 'arquivadas') return archived
    if (tab === 'overview') return active
    return active.filter((a) => TAB_TYPES[tab].includes(a.type))
  }, [tab, active, archived])

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900 md:text-2xl">Contas</h1>
          <p className="text-sm text-gray-500">Onde o seu dinheiro está</p>
        </div>
        <div className="flex gap-2">
          {active.length >= 2 && (
            <button onClick={() => setTransferOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-medium text-gray-600 shadow-sm transition hover:bg-gray-50 active:scale-95">
              <ArrowLeftRight className="h-4 w-4" /> Transferir
            </button>
          )}
          <button onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-md transition hover:bg-primary/90 active:scale-95">
            <Plus className="h-4 w-4" /> Nova conta
          </button>
        </div>
      </div>

      {/* Abas */}
      <div className="-mx-1 overflow-x-auto px-1 scrollbar-hide">
        <div className="flex items-center gap-1 rounded-xl border border-gray-100 bg-white p-1 shadow-sm w-max">
          {TABS.map(({ key, label, icon: Icon, count }) => (
            <button key={key} onClick={() => setTab(key)}
              className={cn(
                'inline-flex flex-shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition sm:px-4',
                tab === key ? 'bg-primary text-primary-foreground shadow-sm' : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700',
              )}>
              <Icon className="h-4 w-4 flex-shrink-0" />
              {label}
              {count !== undefined && count > 0 && (
                <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                  tab === key ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-500')}>{count}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
      ) : tab === 'overview' ? (
        <OverviewTab
          patrimonio={patrimonio} saldoContas={saldoContas}
          totalInvested={totalInvested}
          cartoes={cartoes} totalUsoCartoes={totalUsoCartoes} limiteTotal={limiteTotal}
          investments={investments}
          accounts={active} allAccounts={all} dependents={dependents ?? []} summaryById={summaryById} onCreate={openCreate}
          selectedOrphanAccounts={selectedOrphanAccounts} setSelectedOrphanAccounts={setSelectedOrphanAccounts}
          onLinkInvestment={handleLinkInvestment} isUpdatingInvestment={updateRvInvestment.isPending}
          onAddCard={openCreateCard} onEdit={openEdit} onDelete={setToDelete} onArchive={(a) => updateAccount.mutate({ id: a.id, payload: { archived: true } })}
        />
      ) : (
        <AccountGrid
          accounts={visibleAccounts} allAccounts={all} dependents={dependents ?? []} summaryById={summaryById} archivedView={tab === 'arquivadas'}
          onAddCard={openCreateCard} onEdit={openEdit} onDelete={setToDelete}
          onArchive={(a) => updateAccount.mutate({ id: a.id, payload: { archived: true } })}
          onRestore={(a) => updateAccount.mutate({ id: a.id, payload: { archived: false } })}
        />
      )}

      <AccountModal
        open={modalOpen} account={editing} defaultParentAccountId={newCardParentId}
        onClose={() => { setModalOpen(false); setNewCardParentId(null) }}
        onSubmit={handleSubmit} saving={createAccount.isPending || updateAccount.isPending}
        accounts={all} dependents={dependents ?? []}
      />

      <TransferModal open={transferOpen} onClose={() => setTransferOpen(false)} accounts={active} />

      <ConfirmDialog
        open={!!toDelete}
        title="Excluir conta"
        message={toDelete ? `Excluir "${toDelete.name}"? As transações vinculadas serão mantidas, mas perderão o vínculo com esta conta.` : ''}
        confirmLabel="Excluir"
        onConfirm={() => { if (toDelete) deleteAccount.mutate(toDelete.id); setToDelete(null) }}
        onCancel={() => setToDelete(null)}
      />
    </div>
  )
}

// ===========================================================================
// VISÃO GERAL
// ===========================================================================
interface OverviewProps {
  patrimonio: number
  saldoContas: number
  totalInvested: number
  cartoes: Account[]
  totalUsoCartoes: number
  limiteTotal: number
  accounts: Account[]
  allAccounts: Account[]
  dependents: import('@financeiro/shared').Dependent[]
  investments: Investment[]
  summaryById: Map<string, AccountSummary>
  selectedOrphanAccounts: Record<string, string>
  setSelectedOrphanAccounts: React.Dispatch<React.SetStateAction<Record<string, string>>>
  onCreate: () => void
  onLinkInvestment: (investmentId: string, accountId: string) => Promise<void>
  isUpdatingInvestment: boolean
  onAddCard: (a: Account) => void
  onEdit: (a: Account) => void
  onDelete: (a: Account) => void
  onArchive: (a: Account) => void
}

function OverviewTab({ patrimonio, saldoContas, totalInvested, cartoes, totalUsoCartoes, limiteTotal, accounts, allAccounts, dependents, investments, summaryById, selectedOrphanAccounts, setSelectedOrphanAccounts, onCreate, onLinkInvestment, isUpdatingInvestment, onAddCard, onEdit, onDelete, onArchive }: OverviewProps) {
  // Distribuição do saldo positivo por conta (para a barra de composição)
  const positives = accounts.filter((a) => a.currentBalance > 0 && a.type !== 'cartao')
  const totalPositive = positives.reduce((s, a) => s + a.currentBalance, 0)
  const orphanInvestments = investments.filter((inv) => !inv.accountId)
  const palette = ['#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#84cc16']

  if (accounts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-16 text-center">
        <div className="mb-4 rounded-2xl bg-primary/5 p-5"><WalletIcon className="h-10 w-10 text-primary/50" /></div>
        <p className="text-sm font-semibold text-gray-600">Nenhuma conta cadastrada</p>
        <p className="mt-1 max-w-[240px] text-xs text-gray-400">Adicione suas contas, carteiras e cartões para acompanhar o saldo em um só lugar.</p>
        <button onClick={onCreate} className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
          <Plus className="h-4 w-4" /> Criar primeira conta
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Cards de resumo */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-l-4 border-l-primary/60 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-400"><WalletIcon className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-wider">Patrimônio</span></div>
          <p className={`mt-1.5 text-xl font-bold lg:text-2xl ${patrimonio >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(patrimonio)}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">Contas + investimentos</p>
        </div>
        <div className="rounded-2xl border border-l-4 border-l-emerald-400 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-400"><Landmark className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-wider">Em contas</span></div>
          <p className={`mt-1.5 text-xl font-bold lg:text-2xl ${saldoContas >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(saldoContas)}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">Saldo disponível</p>
        </div>
        <div className="rounded-2xl border border-l-4 border-l-amber-400 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-400"><TrendingUp className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-wider">Investido</span></div>
          <p className="mt-1.5 text-xl font-bold text-gray-900 lg:text-2xl">{formatCurrency(totalInvested)}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">Vinculado a contas</p>
        </div>
        <div className="rounded-2xl border border-l-4 border-l-blue-400 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-gray-400"><CreditCardIcon className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-wider">Cartões</span></div>
          <p className="mt-1.5 text-xl font-bold text-gray-900 lg:text-2xl">{cartoes.length}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">
            Limite: {limiteTotal > 0 ? formatCurrency(limiteTotal) : '—'}
            {totalUsoCartoes > 0 && (
              <span className="text-gray-500"> · Uso: {formatCurrency(totalUsoCartoes)}</span>
            )}
          </p>
        </div>
      </div>

      {/* Composição do saldo por conta */}
      {totalPositive > 0 && (
        <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Composição do saldo</span>
          <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-gray-100">
            {positives.map((a, i) => (
              <div key={a.id} className="h-full first:rounded-l-full last:rounded-r-full"
                style={{ width: `${(a.currentBalance / totalPositive) * 100}%`, backgroundColor: a.color ?? palette[i % palette.length] }}
                title={`${a.name}: ${formatCurrency(a.currentBalance)}`} />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
            {positives.map((a, i) => (
              <div key={a.id} className="flex items-center gap-1.5 text-xs">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: a.color ?? palette[i % palette.length] }} />
                <span className="text-gray-600">{a.name}</span>
                <span className="font-semibold text-gray-800">{((a.currentBalance / totalPositive) * 100).toFixed(0)}%</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {orphanInvestments.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">Investimentos sem conta</span>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{orphanInvestments.length}</span>
          </div>
          <div className="mt-3 space-y-2">
            {orphanInvestments.map((inv) => {
              const selected = selectedOrphanAccounts[inv.id] ?? ''
              return (
                <div key={inv.id} className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-gray-800">{inv.name}</p>
                    <p className="text-[11px] text-gray-500">
                      {inv.ticker ?? 'Ativo'} · {inv.type === 'renda_variavel' ? 'Renda variável' : 'Renda fixa'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <AccountSelect
                      accounts={accounts.filter((a) => a.type !== 'cartao' && a.type !== 'investimento' && !a.archived)}
                      value={selected}
                      onChange={(value) => setSelectedOrphanAccounts((prev) => ({ ...prev, [inv.id]: value }))}
                      emptyLabel="Vincular a..."
                      className="min-w-[170px] rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-amber-200"
                    />
                    <button
                      type="button"
                      onClick={() => void onLinkInvestment(inv.id, selected)}
                      disabled={!selected || isUpdatingInvestment}
                      className="rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Vincular
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Todas as contas */}
      <AccountGrid accounts={accounts} allAccounts={allAccounts} dependents={dependents} summaryById={summaryById} archivedView={false} onAddCard={onAddCard} onEdit={onEdit} onDelete={onDelete} onArchive={onArchive} onRestore={() => {}} />
    </div>
  )
}

// ===========================================================================
// GRID DE CONTAS
// ===========================================================================
interface GridProps {
  accounts: Account[]
  allAccounts: Account[]
  dependents: import('@financeiro/shared').Dependent[]
  summaryById: Map<string, AccountSummary>
  archivedView: boolean
  onAddCard: (a: Account) => void
  onEdit: (a: Account) => void
  onDelete: (a: Account) => void
  onArchive: (a: Account) => void
  onRestore: (a: Account) => void
}

function AccountGrid({ accounts, allAccounts, dependents, summaryById, archivedView, onAddCard, onEdit, onDelete, onArchive, onRestore }: GridProps) {
  if (accounts.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-gray-400">
        {archivedView ? 'Nenhuma conta arquivada.' : 'Nenhuma conta nesta categoria.'}
      </p>
    )
  }
  const byId = new Map(allAccounts.map((a) => [a.id, a]))
  const depById = new Map(dependents.map((d) => [d.id, d.name]))
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {accounts.map((acc) => {
        // Cartões vinculados a esta conta (mostrados como chips no card da conta)
        const linkedCards = acc.type !== 'cartao'
          ? allAccounts.filter((a) => a.type === 'cartao' && a.parentAccountId === acc.id && !a.archived)
          : []
        const parent = acc.parentAccountId ? byId.get(acc.parentAccountId) ?? null : null
        const ownerName = acc.dependentId ? depById.get(acc.dependentId) ?? null : null
        return (
          <AccountCard key={acc.id} account={acc} archivedView={archivedView}
            linkedCards={linkedCards} parentAccount={parent} ownerName={ownerName}
            summary={summaryById.get(acc.id) ?? null}
            onAddCard={() => onAddCard(acc)} onEdit={() => onEdit(acc)} onDelete={() => onDelete(acc)}
            onArchive={() => onArchive(acc)} onRestore={() => onRestore(acc)} />
        )
      })}
    </div>
  )
}

interface CardProps {
  account: Account
  archivedView: boolean
  linkedCards: Account[]
  parentAccount: Account | null
  ownerName: string | null
  summary: AccountSummary | null
  onAddCard: () => void
  onEdit: () => void
  onDelete: () => void
  onArchive: () => void
  onRestore: () => void
}

function AccountCard({ account, archivedView, linkedCards, parentAccount, ownerName, summary, onAddCard, onEdit, onDelete, onArchive, onRestore }: CardProps) {
  const navigate = useNavigate()
  const info = typeInfo(account.type)
  const Icon = info.icon
  const accent = account.color ?? undefined

  return (
    <div className="group flex flex-col rounded-2xl border bg-white p-4 shadow-sm transition hover:shadow-md"
      style={accent ? { borderLeft: `4px solid ${accent}` } : undefined}>
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl p-2.5" style={{ backgroundColor: accent ? `${accent}18` : undefined }}>
            <Icon className="h-5 w-5 text-primary" style={accent ? { color: accent } : undefined} />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-800">{account.name}</p>
            <p className="text-[11px] text-gray-400">
              {info.label}
              {parentAccount && <span className="text-gray-400"> · via {parentAccount.name}</span>}
              {ownerName && <span className="text-violet-400"> · {ownerName}</span>}
            </p>
          </div>
        </div>
        <div className="flex gap-0.5 opacity-0 transition group-hover:opacity-100">
          {archivedView ? (
            <button onClick={onRestore} className="rounded-lg p-1.5 text-gray-300 hover:bg-emerald-50 hover:text-emerald-500" title="Restaurar"><ArchiveRestore className="h-3.5 w-3.5" /></button>
          ) : (
            <>
              <button onClick={onEdit} className="rounded-lg p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-500" title="Editar"><Pencil className="h-3.5 w-3.5" /></button>
              <button onClick={onArchive} className="rounded-lg p-1.5 text-gray-300 hover:bg-amber-50 hover:text-amber-500" title="Arquivar"><Archive className="h-3.5 w-3.5" /></button>
            </>
          )}
          <button onClick={onDelete} className="rounded-lg p-1.5 text-gray-300 hover:bg-red-50 hover:text-red-500" title="Excluir"><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <p className={`mt-3 text-xl font-bold ${account.currentBalance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
        {formatCurrency(account.currentBalance)}
      </p>
      {account.type !== 'cartao' && account.projectedBalance !== undefined && account.projectedBalance !== account.currentBalance && (
        <p className="text-[11px] text-gray-400" title="Saldo atual somando o que está a pagar e a receber até o fim do mês">
          Fim do mês: <span className={cn('font-semibold', account.projectedBalance >= 0 ? 'text-gray-600' : 'text-red-600')}>{formatCurrency(account.projectedBalance)}</span>
        </p>
      )}

      {account.type !== 'cartao' && !archivedView && <ReconcileControl account={account} />}

      {/* Investimentos vinculados a esta conta */}
      {summary && (summary.investedCurrent > 0 || summary.investmentCount > 0) && (
        <div className="mt-2 flex items-center justify-between rounded-lg bg-amber-50 px-2.5 py-1.5">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700">
            <TrendingUp className="h-3.5 w-3.5" /> Investido
          </span>
          <span className="text-xs font-bold text-amber-700">
            {formatCurrency(summary.investedCurrent)}
            <span className="ml-1 font-normal text-amber-500">· {summary.investmentCount} ativo{summary.investmentCount > 1 ? 's' : ''}</span>
          </span>
        </div>
      )}

      {account.type === 'cartao' && !archivedView && <InvoicePanel account={account} />}

      {/* Cartões vinculados a esta conta */}
      {linkedCards.length > 0 && !archivedView && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {linkedCards.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-600">
              <CreditCardIcon className="h-3 w-3" /> {c.name}
            </span>
          ))}
        </div>
      )}

      {!archivedView && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {account.type !== 'cartao' && (
            <button
              type="button"
              onClick={onAddCard}
              className="inline-flex items-center gap-1 rounded-lg border border-primary/20 bg-primary/5 px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary/10"
            >
              <Plus className="h-3 w-3" /> Adicionar cartão
            </button>
          )}
          <button
            onClick={() => navigate('/transactions', { state: { accountId: account.id } })}
            className="inline-flex items-center gap-1 self-start text-[11px] font-medium text-primary hover:underline"
          >
            <ExternalLink className="h-3 w-3" /> Ver transações
            {summary && summary.transactionCount > 0 && (
              <span className="text-gray-400">({summary.transactionCount})</span>
            )}
          </button>
        </div>
      )}
    </div>
  )
}

// ===========================================================================
// CONFERIR SALDO COM O BANCO (cria lançamento de ajuste)
// ===========================================================================
function ReconcileControl({ account }: { account: Account }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const reconcile = useMutation<{ adjustment: number }, Error, number>({
    mutationFn: async (balance) => (await api.post(`/api/accounts/${account.id}/reconcile`, { balance })).data,
    onSuccess: (r) => {
      setOpen(false)
      for (const key of ['accounts', 'transactions', 'analytics', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] })
      toast.success(r.adjustment === 0 ? 'Saldo conferido, estava certo' : `Ajuste de ${formatCurrency(r.adjustment)} lançado`)
    },
  })

  function save() {
    const cleaned = value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.')
    const n = Number(cleaned)
    if (cleaned === '' || isNaN(n)) return
    reconcile.mutate(Math.round(n * 100))
  }

  const checked = account.reconciledAt ? account.reconciledAt.split('-').reverse().join('/') : null
  if (!open) {
    return (
      <button
        onClick={() => { setValue((account.currentBalance / 100).toFixed(2).replace('.', ',')); setOpen(true) }}
        className="mt-1 self-start text-[10px] text-gray-400 hover:text-primary"
        title="Informe o saldo que aparece no banco para acertar diferenças"
      >
        {checked ? `Conferido em ${checked} · conferir de novo` : 'Conferir saldo com o banco'}
      </button>
    )
  }
  return (
    <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-gray-50 p-2">
      <span className="text-[11px] text-gray-500">Saldo no banco R$</span>
      <input
        autoFocus value={value} inputMode="decimal"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setOpen(false) }}
        className="w-24 rounded border border-primary/40 px-1.5 py-0.5 text-xs focus:outline-none"
      />
      <button onClick={save} disabled={reconcile.isPending} className="rounded bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground disabled:opacity-50">Ajustar</button>
      <button onClick={() => setOpen(false)} className="text-[11px] text-gray-400 hover:text-gray-600">Cancelar</button>
    </div>
  )
}

// ===========================================================================
// FATURA DO CARTÃO (linha do tempo, status e pagamento)
// ===========================================================================
const INVOICE_STATUS: Record<InvoiceStatus, { label: string; cls: string }> = {
  aberta: { label: 'Aberta', cls: 'bg-blue-50 text-blue-600' },
  fechada: { label: 'Fechada', cls: 'bg-amber-50 text-amber-700' },
  parcial: { label: 'Paga em parte', cls: 'bg-amber-50 text-amber-700' },
  paga: { label: 'Paga', cls: 'bg-emerald-50 text-emerald-700' },
  vencida: { label: 'Vencida', cls: 'bg-red-50 text-red-600' },
  vazia: { label: 'Sem gastos', cls: 'bg-gray-100 text-gray-500' },
}

function InvoicePanel({ account }: { account: Account }) {
  const { data: overview, isLoading } = useInvoices(account.id, 6)
  const { data: accounts } = useAccounts()
  const [index, setIndex] = useState<number | null>(null)
  const [paying, setPaying] = useState(false)

  const list = useMemo(() => overview?.invoices ?? [], [overview])
  // Padrão: a fatura fechada que ainda falta pagar; senão, a aberta
  const defaultIndex = useMemo(() => {
    if (list.length === 0) return 0
    const due = list.findIndex((i) => ['fechada', 'parcial', 'vencida'].includes(i.status))
    if (due >= 0) return due
    const open = list.findIndex((i) => i.referenceMonth === overview?.openMonth)
    return open >= 0 ? open : 0
  }, [list, overview?.openMonth])
  const current = list[index ?? defaultIndex]
  const maxTotal = Math.max(1, ...list.map((i) => i.total))
  const ddmm = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')

  return (
    <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-500">
          <Receipt className="h-3.5 w-3.5" /> Fatura
        </span>
        {current && (
          <div className="flex items-center gap-1">
            <button onClick={() => setIndex(Math.max(0, (index ?? defaultIndex) - 1))} disabled={(index ?? defaultIndex) === 0}
              className="rounded p-1 text-gray-400 hover:bg-gray-200/60 disabled:opacity-30" title="Fatura anterior"><ChevronLeft className="h-3.5 w-3.5" /></button>
            <span className="min-w-[70px] text-center text-[11px] font-medium text-gray-600">{monthLabel(current.referenceMonth).split(' ')[0].slice(0, 3)}/{current.referenceMonth.slice(2, 4)}</span>
            <button onClick={() => setIndex(Math.min(list.length - 1, (index ?? defaultIndex) + 1))} disabled={(index ?? defaultIndex) >= list.length - 1}
              className="rounded p-1 text-gray-400 hover:bg-gray-200/60 disabled:opacity-30" title="Próxima fatura"><ChevronRight className="h-3.5 w-3.5" /></button>
          </div>
        )}
      </div>

      {isLoading ? (
        <p className="py-2 text-center text-xs text-gray-400">Carregando...</p>
      ) : current ? (
        <div className="space-y-1.5 text-xs">
          <div className="flex items-baseline justify-between">
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', INVOICE_STATUS[current.status].cls)}>{INVOICE_STATUS[current.status].label}</span>
            <span className="text-base font-bold text-gray-900">{formatCurrency(current.total)}</span>
          </div>
          <div className="flex justify-between text-[11px]">
            <span className="text-gray-400">Fecha {ddmm(current.closingDate)}</span>
            <span className="text-gray-400">Vence {ddmm(current.dueDate)}</span>
          </div>
          {current.paidAmount > 0 && (
            <div className="flex justify-between text-[11px]">
              <span className="text-emerald-600">Pago {formatCurrency(current.paidAmount)}</span>
              {current.remaining > 0 && <span className="font-semibold text-gray-700">Falta {formatCurrency(current.remaining)}</span>}
            </div>
          )}
          {current.remaining > 0 && current.status !== 'aberta' && (
            <button onClick={() => setPaying(true)}
              className="mt-1 w-full rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
              Pagar fatura
            </button>
          )}

          {/* Próximas faturas: o peso das parcelas já lançadas */}
          <div className="pt-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Próximas faturas</p>
            <div className="flex h-12 items-end gap-1">
              {list.map((inv, i) => (
                <button key={inv.referenceMonth} onClick={() => setIndex(i)}
                  title={`${inv.referenceMonth.slice(5)}/${inv.referenceMonth.slice(0, 4)}: ${formatCurrency(inv.total)}`}
                  className="flex flex-1 flex-col items-center gap-0.5">
                  <div className={cn('w-full rounded-t', i === (index ?? defaultIndex) ? 'bg-primary' : 'bg-gray-300')}
                    style={{ height: `${Math.max(2, (inv.total / maxTotal) * 36)}px` }} />
                  <span className="text-[9px] text-gray-400">{inv.referenceMonth.slice(5)}</span>
                </button>
              ))}
            </div>
          </div>

          {overview && overview.creditLimit != null && overview.creditLimit > 0 ? (
            <div className="pt-1">
              <div className="mb-1 flex justify-between text-[11px]">
                <span className="text-gray-500">Limite disponível</span>
                <span className={cn('font-semibold', (overview.available ?? 0) < 0 ? 'text-red-600' : 'text-gray-700')}>{formatCurrency(overview.available ?? 0)}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-gray-200">
                <div className={cn('h-full rounded-full', overview.usage / overview.creditLimit >= 0.9 ? 'bg-red-500' : overview.usage / overview.creditLimit >= 0.7 ? 'bg-amber-400' : 'bg-primary')}
                  style={{ width: `${Math.min((overview.usage / overview.creditLimit) * 100, 100)}%` }} />
              </div>
              <p className="mt-0.5 text-[10px] text-gray-400">Usado {formatCurrency(overview.usage)} de {formatCurrency(overview.creditLimit)} (inclui parcelas futuras)</p>
            </div>
          ) : (
            <p className="pt-1 text-[10px] text-amber-600">Sem limite definido.</p>
          )}
          <p className="pt-0.5 text-[10px] text-gray-400">{current.transactionCount} lançamento(s) no ciclo</p>
        </div>
      ) : (
        <p className="py-2 text-center text-xs text-gray-400">Sem dados da fatura.</p>
      )}

      {paying && current && (
        <PayInvoiceModal cardId={account.id} cardName={account.name} month={current.referenceMonth} remaining={current.remaining}
          accounts={accounts ?? []} onClose={() => setPaying(false)} />
      )}
    </div>
  )
}
