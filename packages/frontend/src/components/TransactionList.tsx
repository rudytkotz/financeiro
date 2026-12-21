import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Transaction, Category, Dependent, Account, InvoiceListItem, InvoiceStatus } from '@financeiro/shared'
import { CreditCard, ChevronDown, Clock, ArrowRight, Layers } from 'lucide-react'
import { categoryIcon, categoryColor } from '@/lib/categoryIcon'
import { useInvoices } from '@/hooks/useBills'
import { cn, outflowAmount } from '@/lib/utils'
import { formatBRL } from '@/lib/money'

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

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

function shortDate(iso: string) {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

function signed(out: number) {
  return `${out < 0 ? '+ ' : '− '}${formatBRL(Math.abs(out))}`
}

const STATUS_STYLE: Record<InvoiceStatus, { label: string; cls: string }> = {
  aberta: { label: 'Aberta', cls: 'bg-blue-50 text-blue-700' },
  fechada: { label: 'Fechada, a pagar', cls: 'bg-amber-50 text-amber-700' },
  parcial: { label: 'Paga em parte', cls: 'bg-amber-50 text-amber-700' },
  paga: { label: 'Paga', cls: 'bg-emerald-50 text-emerald-700' },
  vencida: { label: 'Vencida', cls: 'bg-rose-50 text-rose-700' },
  vazia: { label: 'Sem compras', cls: 'bg-gray-100 text-gray-500' },
}

type Lookups = {
  catById: Map<string, Category>
  depById: Map<string, string>
  accById: Map<string, Account>
}

/** Compra no cartão de crédito: quem é paga é a fatura, não a compra. */
export function isCardPurchase(t: Transaction, accById: Map<string, Account>) {
  if (t.kind === 'transfer' || t.kind === 'receita') return false
  if (t.accountId) return accById.get(t.accountId)?.type === 'cartao'
  return (t.paymentMethod || 'credito') === 'credito'
}

function TxIcon({ t, catById, size = 'md' }: { t: Transaction; catById: Lookups['catById']; size?: 'sm' | 'md' }) {
  const cat = t.categoryId ? catById.get(t.categoryId) : undefined
  const Icon = categoryIcon(cat?.name)
  const color = categoryColor(cat?.name, cat?.color)
  return (
    <span className={cn('flex flex-shrink-0 items-center justify-center rounded-full', size === 'sm' ? 'h-8 w-8' : 'h-10 w-10')}
      style={{ background: `${color}1f`, color }}>
      <Icon className={size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]'} />
    </span>
  )
}

function Installment({ t }: { t: Transaction }) {
  if (!t.installmentCurrent || !t.installmentTotal) return null
  const total = Math.abs(t.amount) * t.installmentTotal
  return (
    <span title={`Parcela ${t.installmentCurrent} de ${t.installmentTotal} · compra de ${formatBRL(total)}`}
      className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-100">
      <Layers className="h-3 w-3" />{t.installmentCurrent}/{t.installmentTotal}
      <span className="hidden font-medium text-indigo-500 sm:inline">· de {formatBRL(total)}</span>
    </span>
  )
}

// ---------------------------------------------------------------------------
// Cartão: um bloco por cartão com o total do mês e o status da fatura
// ---------------------------------------------------------------------------

function invoiceFor(t: Transaction, invoices: InvoiceListItem[]) {
  return invoices.find((inv) => t.date > inv.previousClosingDate && t.date <= inv.closingDate)
}

function CardGroup({ accountId, name, items, lookups, onOpen, defaultOpen }: {
  accountId: string | null; name: string; items: Transaction[]; lookups: Lookups
  onOpen: (t: Transaction) => void; defaultOpen: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const { data } = useInvoices(accountId, 3)
  const total = items.reduce((s, t) => s + outflowAmount(t), 0)

  // Faturas em que caem as compras deste mês (normalmente uma ou duas)
  const invoices = useMemo(() => {
    const list = data?.invoices ?? []
    const seen = new Map<string, InvoiceListItem>()
    for (const t of items) {
      const inv = invoiceFor(t, list)
      if (inv) seen.set(inv.referenceMonth, inv)
    }
    return [...seen.values()].sort((a, b) => a.referenceMonth.localeCompare(b.referenceMonth))
  }, [data, items])

  const sorted = useMemo(() => [...items].sort((a, b) => b.date.localeCompare(a.date)), [items])

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center gap-3 px-3 py-3.5 text-left transition hover:bg-gray-50 sm:px-4">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
          <CreditCard className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-gray-900">{name}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-gray-400">{items.length} {items.length === 1 ? 'compra' : 'compras'} no mês</span>
            {invoices.map((inv) => {
              const st = STATUS_STYLE[inv.status]
              const [, m] = inv.referenceMonth.split('-').map(Number)
              return (
                <span key={inv.referenceMonth} className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', st.cls)}
                  title={`Fatura de ${MONTHS_LONG[m - 1]}: vence ${shortDate(inv.dueDate)}`}>
                  Fatura {MONTHS_SHORT[m - 1]} · {st.label}{inv.status !== 'paga' && inv.status !== 'vazia' && <span className="hidden sm:inline"> · vence {shortDate(inv.dueDate)}</span>}
                </span>
              )
            })}
          </span>
        </span>
        <span className="flex-shrink-0 text-right">
          <span className="block text-sm font-bold tabular text-gray-900">{signed(total)}</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-gray-400 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <>
          <ul className="divide-y divide-gray-50 border-t border-gray-100">
            {sorted.map((t) => {
              const out = outflowAmount(t)
              const cat = t.categoryId ? lookups.catById.get(t.categoryId) : undefined
              const meta = [cat?.name ?? 'Sem categoria', t.dependentId ? lookups.depById.get(t.dependentId) : null].filter(Boolean).join(' · ')
              return (
                <li key={t.id}>
                  <button onClick={() => onOpen(t)} aria-label={`Editar ${t.description}`}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-gray-50 sm:px-4">
                    <span className="w-10 flex-shrink-0 text-center text-[11px] font-medium tabular text-gray-400">{shortDate(t.date)}</span>
                    <TxIcon t={t} catById={lookups.catById} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-sm text-gray-800">{t.description}</span>
                      </span>
                      <span className="block truncate text-[11px] text-gray-400">{meta}</span>
                    </span>
                    <span className="flex flex-shrink-0 flex-col items-end gap-1">
                      <span className={cn('text-sm font-medium tabular', out < 0 ? 'text-emerald-600' : 'text-gray-700')}>{signed(out)}</span>
                      <Installment t={t} />
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {accountId && (
            <Link to="/accounts" className="flex items-center justify-center gap-1.5 border-t border-gray-100 py-2.5 text-xs font-semibold text-primary hover:bg-primary/5">
              Ver fatura e pagar <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Demais movimentações (Pix, débito, dinheiro, receitas): lista por dia
// ---------------------------------------------------------------------------

function DayList({ items, lookups, onOpen, onTogglePaid }: {
  items: Transaction[]; lookups: Lookups
  onOpen: (t: Transaction) => void; onTogglePaid: (t: Transaction) => void
}) {
  // Lista corrida (boa para conferir muitas contas): data numa coluna à esquerda
  const sorted = useMemo(() => [...items].sort((a, b) => b.date.localeCompare(a.date)), [items])

  return (
    <ul className="divide-y divide-gray-50 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
      {sorted.map((t, i) => {
        const out = outflowAmount(t)
        const pending = t.paid === false
        const receita = t.kind === 'receita'
        const cat = t.categoryId ? lookups.catById.get(t.categoryId) : undefined
        const acc = t.accountId ? lookups.accById.get(t.accountId)?.name : null
        const meta = [
          t.kind === 'transfer' ? 'Transferência' : cat?.name ?? 'Sem categoria',
          acc,
          t.dependentId ? lookups.depById.get(t.dependentId) : null,
        ].filter(Boolean).join(' · ')
        const sameDay = i > 0 && sorted[i - 1].date === t.date
        return (
          <li key={t.id} className="flex items-center gap-3 px-3 py-2.5 transition hover:bg-gray-50 sm:px-4">
            <button onClick={() => onOpen(t)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Editar ${t.description}`}>
              <span title={dayLabel(t.date)} className={cn('w-10 flex-shrink-0 text-center text-[11px] font-medium tabular', sameDay ? 'text-gray-300' : 'text-gray-500')}>{shortDate(t.date)}</span>
              <TxIcon t={t} catById={lookups.catById} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm text-gray-800">{t.description}</span>
                </span>
                <span className="block truncate text-[11px] text-gray-400">{meta}</span>
              </span>
            </button>
            <span className="flex flex-shrink-0 flex-col items-end gap-1">
              <span className={cn('text-sm font-medium tabular', out < 0 ? 'text-emerald-600' : 'text-gray-700', pending && 'text-gray-400')}>{signed(out)}</span>
              <Installment t={t} />
              {pending && (
                <button onClick={() => onTogglePaid(t)}
                  title={receita ? 'Marcar como recebido hoje' : 'Marcar como pago hoje'}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200 transition hover:bg-amber-100">
                  <Clock className="h-3 w-3" />
                  {receita ? 'A receber' : 'A pagar'}
                </button>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

// ---------------------------------------------------------------------------

export default function TransactionList({ transactions, cats, deps, accs, onOpen, onTogglePaid }: {
  transactions: Transaction[]; cats: Category[]; deps: Dependent[]; accs: Account[]
  onOpen: (t: Transaction) => void; onTogglePaid: (t: Transaction) => void
}) {
  const lookups = useMemo<Lookups>(() => ({
    catById: new Map(cats.map((c) => [c.id, c])),
    depById: new Map(deps.map((d) => [d.id, d.name])),
    accById: new Map(accs.map((a) => [a.id, a])),
  }), [cats, deps, accs])

  const { cards, others } = useMemo(() => {
    const byCard = new Map<string, Transaction[]>()
    const rest: Transaction[] = []
    for (const t of transactions) {
      if (isCardPurchase(t, lookups.accById)) {
        const key = t.accountId ?? ''
        byCard.set(key, [...(byCard.get(key) ?? []), t])
      } else rest.push(t)
    }
    const list = [...byCard.entries()].map(([key, items]) => ({
      accountId: key || null,
      name: key ? lookups.accById.get(key)?.name ?? 'Cartão' : 'Crédito sem cartão definido',
      items,
    }))
    list.sort((a, b) => b.items.length - a.items.length)
    return { cards: list, others: rest }
  }, [transactions, lookups])

  const pendingCount = others.filter((t) => t.paid === false).length

  return (
    <div className="space-y-6 pb-4">
      {cards.length > 0 && (
        <section className="space-y-2">
          <h3 className="flex items-baseline justify-between px-1 text-[11px] font-bold uppercase tracking-wider text-gray-400">
            <span>Cartão de crédito</span>
            <span className="font-medium normal-case tracking-normal">pago de uma vez, na fatura</span>
          </h3>
          {cards.map((c) => (
            <CardGroup key={c.accountId ?? 'none'} {...c} lookups={lookups} onOpen={onOpen} defaultOpen={cards.length === 1 && others.length === 0} />
          ))}
        </section>
      )}

      {others.length > 0 && (
        <section className="space-y-2">
          <h3 className="flex items-baseline justify-between px-1 text-[11px] font-bold uppercase tracking-wider text-gray-400">
            <span>{cards.length > 0 ? 'Pix, débito, dinheiro e receitas' : 'Movimentações'}</span>
            {pendingCount > 0 && <span className="font-semibold normal-case tracking-normal text-amber-600">{pendingCount} a pagar ou receber</span>}
          </h3>
          <DayList items={others} lookups={lookups} onOpen={onOpen} onTogglePaid={onTogglePaid} />
        </section>
      )}
    </div>
  )
}
