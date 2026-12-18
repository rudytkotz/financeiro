import { useState } from 'react'
import type { Transaction } from '@financeiro/shared'
import { AlertTriangle, CalendarClock, CheckCircle2, CreditCard, TrendingDown, TrendingUp } from 'lucide-react'
import { useBills, usePayTransaction } from '@/hooks/useBills'
import { useAccounts } from '@/hooks/useAccounts'
import { useCategories } from '@/hooks/useCategories'
import { PayBillModal, PayInvoiceModal } from '@/components/PayModals'
import { cn } from '@/lib/utils'

function formatCurrency(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function dayLabel(dateISO: string, today: string) {
  const diff = Math.round((Date.parse(`${dateISO}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const ddmm = `${dateISO.slice(8, 10)}/${dateISO.slice(5, 7)}`
  if (diff === 0) return 'Hoje'
  if (diff === 1) return 'Amanhã'
  if (diff < 0) return `${ddmm} · ${Math.abs(diff)} dia${diff === -1 ? '' : 's'} de atraso`
  return `${ddmm} · em ${diff} dias`
}

const RANGES = [7, 15, 30] as const

/** Contas a pagar e a receber: vencidas, próximas e faturas de cartão. */
export default function BillsSection() {
  const [days, setDays] = useState<number>(7)
  const { data, isLoading } = useBills(days)
  const { data: accounts } = useAccounts()
  const { data: categories } = useCategories()
  const quickPay = usePayTransaction()
  const [paying, setPaying] = useState<Transaction | null>(null)
  const [payingInvoice, setPayingInvoice] = useState<{ cardId: string; cardName: string; month: string; remaining: number } | null>(null)

  const catName = (id: string | null) => (id ? categories?.find((c) => c.id === id)?.name : null) ?? 'Sem categoria'
  const accName = (id: string | null) => (id ? accounts?.find((a) => a.id === id)?.name : null)

  if (isLoading || !data) {
    return <div className="flex justify-center py-16"><div className="h-7 w-7 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
  }

  const empty = data.overdue.length === 0 && data.upcoming.length === 0 && data.invoices.length === 0

  function Row({ t }: { t: Transaction }) {
    const late = t.date < data!.today
    const receita = t.kind === 'receita'
    const account = accName(t.accountId)
    return (
      <li className="flex items-center gap-3 px-4 py-3">
        <div className={cn('rounded-lg p-2', receita ? 'bg-emerald-50 text-emerald-600' : late ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600')}>
          {receita ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-gray-800">{t.description}</p>
          <p className={cn('text-[11px]', late ? 'font-semibold text-red-600' : 'text-gray-400')}>
            {dayLabel(t.date, data!.today)} · {catName(t.categoryId)}{account ? ` · ${account}` : ''}
          </p>
        </div>
        <span className={cn('text-sm font-bold whitespace-nowrap', receita ? 'text-emerald-600' : 'text-gray-900')}>{formatCurrency(Math.abs(t.amount))}</span>
        <div className="flex items-center gap-1">
          <button onClick={() => quickPay.mutate({ id: t.id })} disabled={quickPay.isPending}
            title={receita ? 'Marcar como recebido hoje' : 'Marcar como pago hoje'}
            className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            <CheckCircle2 className="h-3.5 w-3.5" /> {receita ? 'Recebido' : 'Pago'}
          </button>
          <button onClick={() => setPaying(t)} className="rounded-lg border border-gray-200 px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-50" title="Informar data, valor ou conta">
            Ajustar
          </button>
        </div>
      </li>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-900 md:text-2xl">A pagar e a receber</h1>
          <p className="mt-0.5 text-xs text-gray-400">Contas vencidas e as próximas. Recorrentes aparecem aqui sozinhas.</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-gray-100 bg-white p-1 shadow-sm">
          {RANGES.map((r) => (
            <button key={r} onClick={() => setDays(r)}
              className={cn('rounded-lg px-3 py-1.5 text-xs font-medium', days === r ? 'bg-primary text-primary-foreground' : 'text-gray-500 hover:bg-gray-50')}>
              {r} dias
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-l-4 border-l-red-400 bg-white px-4 py-3 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Vencido</p>
          <p className="mt-0.5 text-base font-bold text-red-600">{formatCurrency(data.totals.overduePay + data.invoices.filter((i) => i.dueDate < data.today).reduce((s, i) => s + i.remaining, 0))}</p>
        </div>
        <div className="rounded-xl border border-l-4 border-l-amber-400 bg-white px-4 py-3 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">A pagar em {days} dias</p>
          <p className="mt-0.5 text-base font-bold text-gray-900">{formatCurrency(data.totals.upcomingPay + data.invoices.filter((i) => i.dueDate >= data.today).reduce((s, i) => s + i.remaining, 0))}</p>
        </div>
        <div className="col-span-2 rounded-xl border border-l-4 border-l-emerald-400 bg-white px-4 py-3 shadow-sm sm:col-span-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">A receber</p>
          <p className="mt-0.5 text-base font-bold text-emerald-600">{formatCurrency(data.totals.overdueReceive + data.totals.upcomingReceive)}</p>
        </div>
      </div>

      {empty && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-gray-100 bg-white py-14 text-center shadow-sm">
          <CheckCircle2 className="mb-3 h-10 w-10 text-emerald-400" />
          <p className="text-sm font-semibold text-gray-600">Nada pendente nos próximos {days} dias</p>
          <p className="mt-1 max-w-xs text-xs text-gray-400">Lançamentos com data futura e contas recorrentes aparecem aqui até você marcar como pagos.</p>
        </div>
      )}

      {data.invoices.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
          <h2 className="flex items-center gap-2 border-b border-gray-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-gray-400">
            <CreditCard className="h-3.5 w-3.5" /> Faturas de cartão
          </h2>
          <ul className="divide-y divide-gray-50">
            {data.invoices.map((inv) => {
              const late = inv.dueDate < data.today
              return (
                <li key={`${inv.accountId}-${inv.referenceMonth}`} className="flex items-center gap-3 px-4 py-3">
                  <div className={cn('rounded-lg p-2', late ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600')}><CreditCard className="h-4 w-4" /></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-800">Fatura {inv.referenceMonth.slice(5)}/{inv.referenceMonth.slice(0, 4)} · {inv.accountName}</p>
                    <p className={cn('text-[11px]', late ? 'font-semibold text-red-600' : 'text-gray-400')}>
                      {dayLabel(inv.dueDate, data.today)}{inv.status === 'parcial' ? ' · paga em parte' : ''}
                    </p>
                  </div>
                  <span className="whitespace-nowrap text-sm font-bold text-gray-900">{formatCurrency(inv.remaining)}</span>
                  <button onClick={() => setPayingInvoice({ cardId: inv.accountId, cardName: inv.accountName, month: inv.referenceMonth, remaining: inv.remaining })}
                    className="rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
                    Pagar fatura
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {data.overdue.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-red-100 bg-white shadow-sm">
          <h2 className="flex items-center gap-2 border-b border-red-50 bg-red-50/40 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-red-600">
            <AlertTriangle className="h-3.5 w-3.5" /> Vencidas ({data.overdue.length})
          </h2>
          <ul className="divide-y divide-gray-50">{data.overdue.map((t) => <Row key={t.id} t={t} />)}</ul>
        </section>
      )}

      {data.upcoming.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
          <h2 className="flex items-center gap-2 border-b border-gray-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-gray-400">
            <CalendarClock className="h-3.5 w-3.5" /> Próximos {days} dias ({data.upcoming.length})
          </h2>
          <ul className="divide-y divide-gray-50">{data.upcoming.map((t) => <Row key={t.id} t={t} />)}</ul>
        </section>
      )}

      {paying && <PayBillModal transaction={paying} accounts={accounts ?? []} onClose={() => setPaying(null)} />}
      {payingInvoice && <PayInvoiceModal {...payingInvoice} accounts={accounts ?? []} onClose={() => setPayingInvoice(null)} />}
    </div>
  )
}
