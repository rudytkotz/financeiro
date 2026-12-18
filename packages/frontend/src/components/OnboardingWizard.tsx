import { useState } from 'react'
import { Link } from 'react-router-dom'
import { X, Wallet, CreditCard, Banknote, Tags, Send, Check } from 'lucide-react'
import { useAccounts, useCreateAccount } from '@/hooks/useAccounts'
import { useCategories } from '@/hooks/useCategories'
import { useIncome } from '@/hooks/useIncome'
import { useSetIncome } from '@/hooks/useMutations'
import { markOnboardingDone } from '@/hooks/useSettings'
import { patchStoredUser } from '@/hooks/useAuth'
import type { AccountType } from '@financeiro/shared'

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30'

function parseCurrency(value: string): number {
  const cleaned = value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.')
  const n = Number(cleaned)
  return isNaN(n) ? 0 : Math.round(n * 100)
}

function formatCurrency(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function currentMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const STEPS = [
  { key: 'contas', label: 'Contas', icon: Wallet },
  { key: 'cartoes', label: 'Cartões', icon: CreditCard },
  { key: 'renda', label: 'Renda', icon: Banknote },
  { key: 'categorias', label: 'Categorias', icon: Tags },
  { key: 'telegram', label: 'Telegram', icon: Send },
] as const

/** Passo a passo para quem está começando: contas, cartões, renda, categorias e Telegram. */
export default function OnboardingWizard({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0)

  async function finish() {
    try { await markOnboardingDone() } catch { /* tenta de novo na próxima vez */ }
    patchStoredUser({ onboardingDone: true })
    onClose()
  }

  const last = step === STEPS.length - 1
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Primeiros passos">
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-lg rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-gray-900">Primeiros passos</h2>
            <p className="text-xs text-gray-400">Passo {step + 1} de {STEPS.length}. Dá para pular e fazer depois.</p>
          </div>
          <button onClick={finish} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100" title="Fechar e não mostrar de novo">
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="mb-5 flex gap-1">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex-1">
              <button onClick={() => setStep(i)} className={`flex w-full flex-col items-center gap-1 rounded-lg py-1.5 text-[10px] font-medium ${i === step ? 'bg-primary/10 text-primary' : i < step ? 'text-emerald-600' : 'text-gray-400'}`}>
                {i < step ? <Check className="h-4 w-4" /> : <s.icon className="h-4 w-4" />}
                {s.label}
              </button>
            </li>
          ))}
        </ol>

        <div className="min-h-[220px]">
          {step === 0 && <AccountsStep kind="conta" />}
          {step === 1 && <AccountsStep kind="cartao" />}
          {step === 2 && <IncomeStep />}
          {step === 3 && <CategoriesStep onNavigate={finish} />}
          {step === 4 && <TelegramStep />}
        </div>

        <div className="mt-5 flex justify-between gap-2">
          <button onClick={() => (step === 0 ? finish() : setStep(step - 1))} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50">
            {step === 0 ? 'Agora não' : 'Voltar'}
          </button>
          <button onClick={() => (last ? finish() : setStep(step + 1))} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            {last ? 'Concluir' : 'Próximo'}
          </button>
        </div>
      </div>
    </div>
  )
}

function AccountsStep({ kind }: { kind: 'conta' | 'cartao' }) {
  const { data: accounts } = useAccounts()
  const create = useCreateAccount()
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('corrente')
  const [balance, setBalance] = useState('')
  const [limit, setLimit] = useState('')
  const [closingDay, setClosingDay] = useState('')
  const [dueDay, setDueDay] = useState('')

  const isCard = kind === 'cartao'
  const list = (accounts ?? []).filter((a) => !a.archived && (isCard ? a.type === 'cartao' : a.type !== 'cartao'))

  function add(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    const payload = isCard
      ? {
          name: name.trim(), type: 'cartao' as AccountType,
          creditLimit: limit ? parseCurrency(limit) : null,
          closingDay: closingDay ? Number(closingDay) : null,
          dueDay: dueDay ? Number(dueDay) : null,
        }
      : { name: name.trim(), type, initialBalance: parseCurrency(balance) }
    create.mutate(payload, { onSuccess: () => { setName(''); setBalance(''); setLimit(''); setClosingDay(''); setDueDay('') } })
  }

  return (
    <div>
      <p className="mb-3 text-sm text-gray-600">
        {isCard
          ? 'Cadastre seus cartões de crédito. Com o dia de fechamento e de vencimento, as compras caem na fatura certa.'
          : 'Cadastre onde seu dinheiro está: conta corrente, poupança, carteira. O saldo inicial é o valor de hoje.'}
      </p>
      {list.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5">
          {list.map((a) => (
            <li key={a.id} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">{a.name}</li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="grid grid-cols-2 gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={isCard ? 'Ex: Nubank' : 'Ex: Itaú'} className={`${input} col-span-2`} />
        {isCard ? (
          <>
            <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Limite (R$)" className={`${input} col-span-2`} />
            <input type="number" min={1} max={31} value={closingDay} onChange={(e) => setClosingDay(e.target.value)} placeholder="Dia do fechamento" className={input} />
            <input type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="Dia do vencimento" className={input} />
          </>
        ) : (
          <>
            <select value={type} onChange={(e) => setType(e.target.value as AccountType)} className={input}>
              <option value="corrente">Conta corrente</option>
              <option value="poupanca">Poupança</option>
              <option value="carteira">Carteira (dinheiro)</option>
              <option value="investimento">Investimento</option>
              <option value="outro">Outra</option>
            </select>
            <input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="Saldo hoje (R$)" className={input} />
          </>
        )}
        <button type="submit" disabled={create.isPending || !name.trim()} className="col-span-2 rounded-lg border border-primary/40 bg-primary/5 py-2 text-sm font-semibold text-primary hover:bg-primary/10 disabled:opacity-50">
          {create.isPending ? 'Salvando...' : isCard ? 'Adicionar cartão' : 'Adicionar conta'}
        </button>
      </form>
    </div>
  )
}

function IncomeStep() {
  const month = currentMonth()
  const { data: income } = useIncome(month)
  const setIncome = useSetIncome()
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState('5')

  return (
    <div>
      <p className="mb-3 text-sm text-gray-600">Qual é a sua renda mensal (salário)? Ela entra sozinha todo mês como receita, no dia que você escolher.</p>
      {income && income.amount > 0 && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">Renda atual: {formatCurrency(income.amount)}</p>
      )}
      <form className="grid grid-cols-2 gap-2" onSubmit={(e) => {
        e.preventDefault()
        const cents = parseCurrency(amount)
        if (cents <= 0) return
        setIncome.mutate({ month, payload: { amount: cents, dayOfMonth: Number(day) || 5 } }, { onSuccess: () => setAmount('') })
      }}>
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Valor (R$)" className={input} />
        <input type="number" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} placeholder="Dia do pagamento" className={input} />
        <button type="submit" disabled={setIncome.isPending} className="col-span-2 rounded-lg border border-primary/40 bg-primary/5 py-2 text-sm font-semibold text-primary hover:bg-primary/10 disabled:opacity-50">
          {setIncome.isPending ? 'Salvando...' : 'Salvar renda'}
        </button>
      </form>
    </div>
  )
}

function CategoriesStep({ onNavigate }: { onNavigate: () => void }) {
  const { data: categories } = useCategories()
  const expense = (categories ?? []).filter((c) => c.kind !== 'receita' && !c.parentId)
  return (
    <div>
      <p className="mb-3 text-sm text-gray-600">Estas são as suas categorias de gasto. Dá para criar subcategorias e regras que categorizam sozinhas.</p>
      <ul className="mb-3 flex max-h-36 flex-wrap gap-1.5 overflow-auto">
        {expense.map((c) => (
          <li key={c.id} className="rounded-full px-2.5 py-1 text-xs text-white" style={{ background: c.color ?? '#6366f1' }}>{c.name}</li>
        ))}
      </ul>
      <Link to="/transactions" state={{ tab: 'categories' }} onClick={onNavigate} className="text-sm font-medium text-primary hover:underline">
        Ajustar categorias agora
      </Link>
    </div>
  )
}

function TelegramStep() {
  return (
    <div className="space-y-2 text-sm text-gray-600">
      <p>Com o Telegram você lança um gasto em segundos e recebe alertas de contas a vencer.</p>
      <p><b>1.</b> Abra o bot: <a href="https://t.me/Riiquinho_bot" target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">@Riiquinho_bot</a></p>
      <p><b>2.</b> Envie <code className="rounded bg-gray-100 px-1">/vincular seu_usuario sua_senha</code></p>
      <p><b>3.</b> Depois é só mandar, por exemplo, <code className="rounded bg-gray-100 px-1">45,90 mercado</code> ou <code className="rounded bg-gray-100 px-1">+3500 salário</code>.</p>
    </div>
  )
}
