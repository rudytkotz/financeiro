import { useEffect, useRef, useState, useMemo } from 'react'
import type { Transaction, Category, Dependent, Account } from '@financeiro/shared'
import { CreditCard, Smartphone, Wallet, Banknote, TrendingUp, TrendingDown, Undo2, Paperclip, X as XIcon, Tag, Sparkles, ChevronDown, CalendarDays } from 'lucide-react'
import { fetchRuleMatch } from '@/hooks/useBills'
import { CategoryOptions } from '@/lib/categories'

function todayLocalISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type OperationType = 'despesa' | 'reembolso'
type TxKind = 'despesa' | 'receita'

const PAYMENT_METHODS = [
  { value: 'credito',   label: 'Crédito',   icon: CreditCard },
  { value: 'debito',    label: 'Débito',     icon: Wallet },
  { value: 'pix',       label: 'Pix',        icon: Smartphone },
  { value: 'dinheiro',  label: 'Dinheiro',   icon: Banknote },
  { value: 'outros',    label: 'Outros',     icon: Wallet },
] as const

export interface TransactionModalProps {
  open: boolean
  onClose: () => void
  onSubmit: (data: {
    date: string
    description: string
    amount: number
    categoryId: string
    dependentId: string | null
    accountId: string | null
    kind: TxKind
    operationType: OperationType
    installmentTotal: number
    paymentMethod: string
    tags: string | null
    attachmentUrl: string | null
    attachmentName: string | null
    paid?: boolean
  }) => Promise<void>
  categories: Category[]
  dependents?: Dependent[]
  accounts?: Account[]
  transaction?: Transaction | null
}

interface FormErrors {
  date?: string
  description?: string
  amount?: string
  categoryId?: string
  installmentTotal?: string
}

function centsToBrl(cents: number): string {
  return (Math.abs(cents) / 100).toFixed(2).replace('.', ',')
}

function brlToCents(value: string): number | null {
  const cleaned = value
    .replace(/\s/g, '')
    .replace('R$', '')
    .replace('-', '')
    .replace(/\./g, '')
    .replace(',', '.')
  const num = parseFloat(cleaned)
  if (isNaN(num) || num <= 0) return null
  return Math.round(num * 100)
}

function detectOperationType(cents: number): OperationType {
  return cents < 0 ? 'reembolso' : 'despesa'
}

export default function TransactionModal({
  open,
  onClose,
  onSubmit,
  categories,
  dependents = [],
  accounts = [],
  transaction,
}: TransactionModalProps) {
  const isEdit = !!transaction
  const overlayRef = useRef<HTMLDivElement>(null)
  const firstInputRef = useRef<HTMLInputElement>(null)

  const [date, setDate] = useState('')
  const [description, setDescription] = useState('')
  const [amountDisplay, setAmountDisplay] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [dependentId, setDependentId] = useState<string>('')
  const [accountId, setAccountId] = useState<string>('')
  const [kind, setKind] = useState<TxKind>('despesa')
  const [operationType, setOperationType] = useState<OperationType>('despesa')
  const [paymentMethod, setPaymentMethod] = useState('credito')
  const [installmentTotal, setInstallmentTotal] = useState(1)
  const [tags, setTags] = useState('')
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null)
  const [attachmentName, setAttachmentName] = useState<string | null>(null)
  // Status: pago/recebido. Enquanto o usuário não mexer, segue a data e a conta.
  const [paid, setPaid] = useState(true)
  const [paidTouched, setPaidTouched] = useState(false)
  const [ruleHint, setRuleHint] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [errors, setErrors] = useState<FormErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState('')

  // Dependente principal — usado como default ao abrir o modal para nova transação
  const mainDependent = useMemo(() => dependents.find((d) => d.isMain), [dependents])

  // Contas separadas por tipo para agrupar o seletor (cartões x contas)
  const cardAccounts = useMemo(() => accounts.filter((a) => a.type === 'cartao'), [accounts])
  const nonCardAccounts = useMemo(() => accounts.filter((a) => a.type !== 'cartao'), [accounts])
  const accountName = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a.name]))
    return (id: string) => byId.get(id) ?? ''
  }, [accounts])

  // Initialize form when opening or when transaction changes
  useEffect(() => {
    if (open) {
      if (transaction) {
        setDate(transaction.date)
        setDescription(transaction.description)
        setAmountDisplay(centsToBrl(transaction.amount))
        setCategoryId(transaction.categoryId ?? '')
        setDependentId(transaction.dependentId ?? '')
        setAccountId(transaction.accountId ?? '')
        setKind(transaction.kind === 'receita' ? 'receita' : 'despesa')
        setOperationType(detectOperationType(transaction.amount))
        setPaymentMethod((transaction as any).paymentMethod ?? 'credito')
        setInstallmentTotal(transaction.installmentTotal ?? 1)
        setTags(transaction.tags ?? '')
        setAttachmentUrl(transaction.attachmentUrl ?? null)
        setAttachmentName(transaction.attachmentName ?? null)
        setPaid(transaction.paid ?? true)
        setPaidTouched(true)
      } else {
        setDate(todayLocalISO())
        setDescription('')
        setAmountDisplay('')
        setCategoryId('')
        // Pré-selecionar o dependente principal se existir
        setDependentId(mainDependent?.id ?? '')
        setAccountId('')
        setKind('despesa')
        setOperationType('despesa')
        setPaymentMethod('credito')
        setInstallmentTotal(1)
        setTags('')
        setAttachmentUrl(null)
        setAttachmentName(null)
        setPaid(true)
        setPaidTouched(false)
      }
      setRuleHint('')
      setMoreOpen(Boolean(transaction?.tags || transaction?.attachmentUrl))
      setErrors({})
      setServerError('')
    }
  }, [open, transaction, mainDependent])

  // Compra no cartão conta como realizada (quem fica a pagar é a fatura)
  const isCardAccount = useMemo(() => cardAccounts.some((a) => a.id === accountId), [cardAccounts, accountId])
  useEffect(() => {
    if (!open || paidTouched) return
    setPaid(isCardAccount || !date || date <= todayLocalISO())
  }, [open, paidTouched, date, isCardAccount])

  /** Ao sair da descrição: aplica a regra automática que casar (só nos campos vazios). */
  async function applyRuleSuggestion() {
    if (isEdit) return
    const match = await fetchRuleMatch(description)
    if (!match) return
    const applied: string[] = []
    if (match.categoryId && !categoryId && categories.some((c) => c.id === match.categoryId)) {
      setCategoryId(match.categoryId)
      applied.push('categoria')
    }
    if (match.accountId && !accountId && accounts.some((a) => a.id === match.accountId)) {
      setAccountId(match.accountId)
      applied.push('conta')
    }
    if (match.dependentId && (!dependentId || dependentId === mainDependent?.id) && dependents.some((d) => d.id === match.dependentId)) {
      setDependentId(match.dependentId)
      applied.push('dependente')
    }
    if (applied.length > 0) setRuleHint(`Preenchido pela regra automática: ${applied.join(', ')}.`)
  }

  // Focus first input when modal opens
  useEffect(() => {
    if (open) {
      setTimeout(() => firstInputRef.current?.focus(), 50)
    }
  }, [open])

  // Close on Escape
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  function validate(): FormErrors {
    const errs: FormErrors = {}
    if (!date) errs.date = 'Data é obrigatória'
    if (!description.trim()) errs.description = 'Descrição é obrigatória'
    else if (description.trim().length > 255) errs.description = 'Descrição deve ter no máximo 255 caracteres'
    const cents = brlToCents(amountDisplay)
    if (cents === null) errs.amount = 'Valor mínimo: R$ 0,01'
    else if (cents > 999999999) errs.amount = 'Valor máximo: R$ 9.999.999,99'
    if (!categoryId) errs.categoryId = 'Categoria é obrigatória'
    if (!Number.isInteger(installmentTotal) || installmentTotal < 1 || installmentTotal > 24) {
      errs.installmentTotal = 'Parcelas: entre 1 e 24'
    }
    return errs
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const validationErrors = validate()
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors)
      return
    }
    setErrors({})
    setServerError('')
    setSubmitting(true)
    const cents = brlToCents(amountDisplay)!
    const payload: Record<string, unknown> = {
      date,
      description: description.trim(),
      amount: cents,
      categoryId,
      dependentId: dependentId || null,
      accountId: accountId || null,
      kind,
      operationType,
      installmentTotal,
      paymentMethod,
    }
    // No cartão, a compra conta como realizada; quem fica a pagar é a fatura
    const effectivePaid = isCardAccount || (kind !== 'receita' && paymentMethod === 'credito') ? true : paid
    if (!isEdit || effectivePaid !== (transaction?.paid ?? true)) payload.paid = effectivePaid

    const trimmedTags = tags.trim()
    const hasExistingMetadata = Boolean(transaction?.tags || transaction?.attachmentUrl || transaction?.attachmentName)
    const hasNewMetadata = Boolean(trimmedTags || attachmentUrl || attachmentName)

    if (hasExistingMetadata || hasNewMetadata) {
      payload.tags = trimmedTags || null
    }

    if (attachmentUrl || attachmentName || transaction?.attachmentUrl || transaction?.attachmentName) {
      payload.attachmentUrl = attachmentUrl ?? null
      payload.attachmentName = attachmentName ?? null
    }

    try {
      await onSubmit(payload as Parameters<typeof onSubmit>[0])
      onClose()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro ao salvar transação. Tente novamente.'
      setServerError(message)
    } finally {
      setSubmitting(false)
    }
  }

  function handleOverlayClick(e: React.MouseEvent) {
    if (e.target === overlayRef.current) onClose()
  }

  if (!open) return null

  const isReembolso = operationType === 'reembolso'
  // Tipo único para o usuário: Despesa, Receita ou Reembolso
  const txType: 'despesa' | 'receita' | 'reembolso' = kind === 'receita' ? 'receita' : isReembolso ? 'reembolso' : 'despesa'
  function chooseType(t: 'despesa' | 'receita' | 'reembolso') {
    if (t === 'receita') { setKind('receita'); setOperationType('despesa') }
    else if (t === 'reembolso') { setKind('despesa'); setOperationType('reembolso') }
    else { setKind('despesa'); setOperationType('despesa') }
  }
  const TYPES = [
    { key: 'despesa' as const, label: 'Despesa', icon: TrendingDown, active: 'bg-white text-rose-600 shadow-sm' },
    { key: 'receita' as const, label: 'Receita', icon: TrendingUp, active: 'bg-white text-emerald-600 shadow-sm' },
    { key: 'reembolso' as const, label: 'Reembolso', icon: Undo2, active: 'bg-white text-sky-600 shadow-sm' },
  ]
  const amountColor = txType === 'despesa' ? 'text-gray-900' : txType === 'receita' ? 'text-emerald-600' : 'text-sky-600'
  const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()

  const inputCls = (err?: string) =>
    `w-full rounded-xl border bg-gray-50/60 px-3 py-2.5 text-sm transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary ${err ? 'border-red-400' : 'border-gray-200'}`
  const labelCls = 'mb-1 block text-xs font-medium text-gray-500'

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-end justify-center bg-gray-900/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={handleOverlayClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="transaction-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl animate-in slide-in-from-bottom duration-200 sm:rounded-3xl sm:zoom-in-95">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-5 pb-2 pt-4 sm:px-6 sm:pt-5">
          <h2 id="transaction-modal-title" className="text-lg font-bold text-gray-900">
            {isEdit ? 'Editar transação' : 'Nova transação'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-full p-2 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700">
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-4 sm:px-6">
            {serverError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{serverError}</div>
            )}

            {/* Tipo: Despesa / Receita / Reembolso */}
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-gray-100 p-1" role="group" aria-label="Tipo da transação">
              {TYPES.map(({ key, label, icon: Icon, active }) => (
                <button key={key} type="button" onClick={() => chooseType(key)} aria-pressed={txType === key}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-semibold transition ${txType === key ? active : 'text-gray-500 hover:text-gray-700'}`}>
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>

            {/* Valor em destaque */}
            <div className="text-center">
              <label htmlFor="tx-amount" className="sr-only">Valor (R$)</label>
              <div className="flex items-baseline justify-center gap-1.5">
                <span className="text-xl font-semibold text-gray-400">R$</span>
                <input
                  ref={firstInputRef}
                  id="tx-amount"
                  type="text"
                  inputMode="decimal"
                  value={amountDisplay}
                  onChange={(e) => setAmountDisplay(e.target.value)}
                  placeholder="0,00"
                  className={`w-48 bg-transparent text-center text-4xl font-bold tracking-tight placeholder:text-gray-300 focus:outline-none tabular ${amountColor}`}
                />
              </div>
              <div className={`mx-auto mt-1 h-0.5 w-56 rounded-full ${errors.amount ? 'bg-red-400' : 'bg-gray-100'}`} />
              {errors.amount && <p className="mt-1 text-xs text-red-600">{errors.amount}</p>}
            </div>

            {/* Descrição */}
            <div>
              <label htmlFor="tx-description" className={labelCls}>Descrição</label>
              <input
                id="tx-description"
                type="text"
                maxLength={255}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={() => void applyRuleSuggestion()}
                placeholder={txType === 'receita' ? 'Ex: Salário' : 'Ex: Supermercado'}
                className={inputCls(errors.description)}
              />
              {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description}</p>}
              {ruleHint && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-violet-600"><Sparkles className="h-3 w-3" /> {ruleHint}</p>
              )}
            </div>

            {/* Categoria + Data */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="tx-category" className={labelCls}>Categoria</label>
                <select id="tx-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls(errors.categoryId)}>
                  <option value="">Selecione...</option>
                  <CategoryOptions categories={categories} kind={kind} include={categoryId} />
                </select>
                {errors.categoryId && <p className="mt-1 text-xs text-red-600">{errors.categoryId}</p>}
              </div>
              <div>
                <label htmlFor="tx-date" className={labelCls}>Data</label>
                <input id="tx-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls(errors.date)} />
                <div className="mt-1.5 flex gap-1.5">
                  {[{ v: todayLocalISO(), l: 'Hoje' }, { v: yesterday, l: 'Ontem' }].map(({ v, l }) => (
                    <button key={l} type="button" onClick={() => setDate(v)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${date === v ? 'bg-primary/10 text-primary' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                      <CalendarDays className="h-3 w-3" /> {l}
                    </button>
                  ))}
                </div>
                {errors.date && <p className="mt-1 text-xs text-red-600">{errors.date}</p>}
              </div>
            </div>

            {/* Forma de pagamento */}
            <div>
              <span className={labelCls}>Forma de pagamento</span>
              <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Forma de pagamento">
                {PAYMENT_METHODS.map(({ value, label, icon: Icon }) => (
                  <button key={value} type="button" onClick={() => setPaymentMethod(value)} aria-pressed={paymentMethod === value}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[11px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                      paymentMethod === value ? 'border-primary bg-primary/10 text-primary' : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}>
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Conta/cartão + Dependente */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {accounts.length > 0 && (
                <div>
                  <label htmlFor="tx-account" className={labelCls}>
                    {paymentMethod === 'credito' ? 'Cartão' : 'Conta'} <span className="text-gray-400">(opcional)</span>
                  </label>
                  <select id="tx-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls()}>
                    <option value="">Nenhuma</option>
                    {cardAccounts.length > 0 && (
                      <optgroup label="Cartões de crédito">
                        {cardAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.name}{acc.parentAccountId ? ` (${accountName(acc.parentAccountId)})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {nonCardAccounts.length > 0 && (
                      <optgroup label="Contas e carteiras">
                        {nonCardAccounts.map((acc) => <option key={acc.id} value={acc.id}>{acc.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                  {paymentMethod === 'credito' && cardAccounts.length === 0 && (
                    <p className="mt-1 text-[11px] text-gray-400">Nenhum cartão cadastrado. Cadastre em Contas e cartões.</p>
                  )}
                </div>
              )}
              {dependents.length > 0 && (
                <div>
                  <label htmlFor="tx-dependent" className={labelCls}>
                    De quem é {mainDependent && !isEdit && <span className="text-violet-500">(padrão: {mainDependent.name})</span>}
                  </label>
                  <select id="tx-dependent" value={dependentId} onChange={(e) => setDependentId(e.target.value)} className={inputCls()}>
                    <option value="">Pessoal (meu)</option>
                    {dependents.map((dep) => (
                      <option key={dep.id} value={dep.id}>{dep.name}{dep.isMain ? ' ⭐' : ''}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Parcelamento — apenas em criação */}
            {!isEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-gray-500">Parcelas</span>
                <div className="flex rounded-xl bg-gray-100 p-0.5" role="group" aria-label="Parcelamento">
                  <button type="button" onClick={() => setInstallmentTotal(1)} aria-pressed={installmentTotal === 1}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${installmentTotal === 1 ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>À vista</button>
                  <button type="button" onClick={() => installmentTotal === 1 && setInstallmentTotal(2)} aria-pressed={installmentTotal > 1}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${installmentTotal > 1 ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>Parcelado</button>
                </div>
                {installmentTotal > 1 && (
                  <select value={installmentTotal} onChange={(e) => setInstallmentTotal(Number(e.target.value))} aria-label="Número de parcelas"
                    className={`rounded-xl border bg-gray-50/60 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 ${errors.installmentTotal ? 'border-red-400' : 'border-gray-200'}`}>
                    {Array.from({ length: 23 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n}>
                        {n}x{amountDisplay ? ` de R$ ${((brlToCents(amountDisplay) ?? 0) / n / 100).toFixed(2).replace('.', ',')}` : ''}
                      </option>
                    ))}
                  </select>
                )}
                {errors.installmentTotal && <p className="w-full text-xs text-red-600">{errors.installmentTotal}</p>}
              </div>
            )}

            {/* Pago / a pagar — no cartão quem é paga é a fatura */}
            {(isCardAccount || (kind !== 'receita' && paymentMethod === 'credito')) ? (
              <p className="flex items-start gap-2 rounded-2xl bg-indigo-50 px-4 py-3 text-[12px] text-indigo-800">
                <CreditCard className="mt-0.5 h-4 w-4 flex-shrink-0" />
                Compra no cartão: entra na fatura, e você marca como paga a fatura inteira, não cada compra.
              </p>
            ) : (
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-gray-50 px-4 py-3">
              <span>
                <span className="block text-sm font-medium text-gray-800">{kind === 'receita' ? 'Já recebido' : 'Já foi pago'}</span>
                <span className="block text-[11px] text-gray-500">
                  {paid
                    ? 'Entra no saldo atual da conta.'
                    : kind === 'receita'
                      ? 'Fica em "A receber" até você confirmar.'
                      : 'Fica em "A pagar" e entra nos lembretes de vencimento.'}
                </span>
              </span>
              <input type="checkbox" checked={paid} onChange={(e) => { setPaid(e.target.checked); setPaidTouched(true) }} className="peer sr-only" />
              <span aria-hidden="true" className="relative h-6 w-11 flex-shrink-0 rounded-full bg-gray-300 transition peer-checked:bg-emerald-500 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5" />
            </label>
            )}

            {/* Mais opções: tags e comprovante */}
            <div>
              <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}
                className="flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800">
                <ChevronDown className={`h-4 w-4 transition ${moreOpen ? 'rotate-180' : ''}`} /> Mais opções (tags e comprovante)
              </button>
              {moreOpen && (
                <div className="mt-3 space-y-3">
                  <div>
                    <label htmlFor="tx-tags" className={`${labelCls} flex items-center gap-1.5`}>
                      <Tag className="h-3.5 w-3.5" /> Tags <span className="text-gray-400">(separe por vírgula)</span>
                    </label>
                    <input id="tx-tags" type="text" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Ex: viagem, presente" className={inputCls()} />
                  </div>
                  <div>
                    <span className={`${labelCls} flex items-center gap-1.5`}>
                      <Paperclip className="h-3.5 w-3.5" /> Comprovante <span className="text-gray-400">(imagem ou PDF)</span>
                    </span>
                    {attachmentUrl ? (
                      <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                        <span className="truncate text-gray-600">{attachmentName ?? 'Anexo'}</span>
                        <button type="button" onClick={() => { setAttachmentUrl(null); setAttachmentName(null) }} className="rounded p-1 text-gray-400 hover:text-red-500" aria-label="Remover anexo"><XIcon className="h-4 w-4" /></button>
                      </div>
                    ) : (
                      <input type="file" accept="image/*,application/pdf"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          if (file.size > 1_500_000) { setServerError('Anexo muito grande (máx 1,5 MB).'); return }
                          const reader = new FileReader()
                          reader.onload = () => { setAttachmentUrl(String(reader.result)); setAttachmentName(file.name) }
                          reader.readAsDataURL(file)
                        }}
                        className="w-full text-xs text-gray-500 file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-primary/20" />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Ações — fixas no rodapé */}
          <div className="flex gap-3 border-t border-gray-100 bg-white px-5 py-3 sm:px-6 safe-bottom">
            <button type="button" onClick={onClose} disabled={submitting}
              className="flex-1 rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 sm:flex-none">
              Cancelar
            </button>
            <button type="submit" disabled={submitting}
              className={`flex-[2] rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-md transition disabled:opacity-50 sm:flex-1 ${
                txType === 'receita' ? 'bg-emerald-600 shadow-emerald-600/20 hover:bg-emerald-700'
                  : txType === 'reembolso' ? 'bg-sky-600 shadow-sky-600/20 hover:bg-sky-700'
                  : 'bg-primary shadow-primary/20 hover:bg-primary/90'
              }`}>
              {submitting ? 'Salvando...' : isEdit ? 'Salvar alterações' : 'Adicionar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
