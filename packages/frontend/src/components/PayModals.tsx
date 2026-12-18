import { useEffect, useState } from 'react'
import type { Account, Transaction } from '@financeiro/shared'
import { X } from 'lucide-react'
import AccountSelect from '@/components/AccountSelect'
import { usePayInvoice, usePayTransaction } from '@/hooks/useBills'

function todayLocalISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function centsToInput(cents: number): string {
  return (Math.abs(cents) / 100).toFixed(2).replace('.', ',')
}

export function inputToCents(value: string): number | null {
  const n = Number(value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100)
}

function formatCurrency(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

const inputCls = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30'

/** Confirma o pagamento (ou recebimento) de um lançamento, com data, valor e conta. */
export function PayBillModal({ transaction, accounts, onClose }: { transaction: Transaction; accounts: Account[]; onClose: () => void }) {
  const pay = usePayTransaction()
  const [date, setDate] = useState(todayLocalISO())
  const [amount, setAmount] = useState(centsToInput(transaction.amount))
  const [accountId, setAccountId] = useState(transaction.accountId ?? '')
  const [error, setError] = useState('')
  const receita = transaction.kind === 'receita'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const cents = inputToCents(amount)
    if (!cents) return setError('Informe um valor válido.')
    await pay.mutateAsync({ id: transaction.id, payload: { paidAt: date, amount: cents, accountId: accountId || null } })
    onClose()
  }

  return (
    <Shell title={receita ? 'Confirmar recebimento' : 'Confirmar pagamento'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-gray-600">{transaction.description}</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="pay-date" className="mb-1 block text-xs font-medium text-gray-500">{receita ? 'Recebido em' : 'Pago em'}</label>
            <input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pay-amount" className="mb-1 block text-xs font-medium text-gray-500">Valor (R$)</label>
            <input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </div>
        </div>
        <div>
          <label htmlFor="pay-account" className="mb-1 block text-xs font-medium text-gray-500">{receita ? 'Entrou na conta' : 'Saiu da conta'}</label>
          <AccountSelect id="pay-account" accounts={accounts} value={accountId} onChange={setAccountId} emptyLabel="Nenhuma" className={inputCls} />
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button type="submit" disabled={pay.isPending} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {pay.isPending ? 'Salvando…' : receita ? 'Recebido' : 'Pago'}
          </button>
        </div>
      </form>
    </Shell>
  )
}

/** Pagamento (total ou parcial) de uma fatura de cartão: transferência da conta para o cartão. */
export function PayInvoiceModal({
  cardId, cardName, month, remaining, accounts, onClose,
}: { cardId: string; cardName: string; month: string; remaining: number; accounts: Account[]; onClose: () => void }) {
  const pay = usePayInvoice()
  const card = accounts.find((a) => a.id === cardId)
  const [fromAccountId, setFromAccountId] = useState(card?.parentAccountId ?? '')
  const [amount, setAmount] = useState(centsToInput(remaining))
  const [date, setDate] = useState(todayLocalISO())
  const [error, setError] = useState('')
  const label = `${month.slice(5)}/${month.slice(0, 4)}`

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const cents = inputToCents(amount)
    if (!cents) return setError('Informe um valor válido.')
    if (!fromAccountId) return setError('Escolha a conta de onde sai o pagamento.')
    await pay.mutateAsync({ accountId: cardId, payload: { month, fromAccountId, amount: cents, date } })
    onClose()
  }

  return (
    <Shell title={`Pagar fatura ${label} · ${cardName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-gray-600">Falta pagar <strong>{formatCurrency(remaining)}</strong>. Pode pagar só uma parte.</p>
        <div>
          <label htmlFor="inv-from" className="mb-1 block text-xs font-medium text-gray-500">Pagar com a conta</label>
          <AccountSelect id="inv-from" accounts={accounts.filter((a) => a.type !== 'cartao')} value={fromAccountId} onChange={setFromAccountId} emptyLabel="Escolha a conta" className={inputCls} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="inv-amount" className="mb-1 block text-xs font-medium text-gray-500">Valor (R$)</label>
            <input id="inv-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="inv-date" className="mb-1 block text-xs font-medium text-gray-500">Data</label>
            <input id="inv-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button type="submit" disabled={pay.isPending} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {pay.isPending ? 'Salvando…' : 'Registrar pagamento'}
          </button>
        </div>
      </form>
    </Shell>
  )
}
