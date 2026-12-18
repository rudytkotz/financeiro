import { useState, useEffect } from 'react'
import { useCreateRfInvestment, useUpdateRfInvestment, useTesouroBonds } from '@/hooks/useInvestments'
import { useAccounts } from '@/hooks/useAccounts'
import AccountSelect from '@/components/AccountSelect'
import type { RfAssetClass, RateType, Investment } from '@financeiro/shared'
import { X } from 'lucide-react'

const ASSET_CLASSES: Array<{ value: RfAssetClass; label: string }> = [
  { value: 'cdb', label: 'CDB' },
  { value: 'tesouro', label: 'Tesouro' },
  { value: 'lci', label: 'LCI' },
  { value: 'lca', label: 'LCA' },
  { value: 'debenture', label: 'Debênture' },
  { value: 'outro', label: 'Outro' },
]

const RATE_TYPES: Array<{ value: RateType; label: string; hint: string }> = [
  { value: 'pos_cdi', label: '% do CDI', hint: 'Ex: 110 (= 110% do CDI)' },
  { value: 'prefixado', label: 'Prefixado', hint: 'Ex: 12 (= 12% a.a.)' },
  { value: 'ipca_mais', label: 'IPCA+', hint: 'Ex: 6 (= IPCA + 6% a.a.)' },
]

function brlToCents(value: string): number | null {
  const n = Number(value.replace(/\s/g, '').replace('R$', '').replace(/\./g, '').replace(',', '.'))
  if (isNaN(n) || n <= 0) return null
  return Math.round(n * 100)
}

export default function NewRfModal({ open, onClose, editing }: { open: boolean; onClose: () => void; editing?: Investment | null }) {
  const createMutation = useCreateRfInvestment()
  const updateMutation = useUpdateRfInvestment()
  const { data: accounts } = useAccounts()
  const isEdit = !!editing
  const [name, setName] = useState('')
  const [assetClass, setAssetClass] = useState<RfAssetClass>('cdb')
  const [amount, setAmount] = useState('')
  const [applicationDate, setApplicationDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [maturityDate, setMaturityDate] = useState('')
  const [rateType, setRateType] = useState<RateType>('pos_cdi')
  const [rateValue, setRateValue] = useState('')
  const [accountId, setAccountId] = useState('')
  const [bondType, setBondType] = useState('')
  const [bondQuantity, setBondQuantity] = useState('')
  const [error, setError] = useState('')
  const isTesouro = assetClass === 'tesouro'
  const { data: bonds, isLoading: bondsLoading } = useTesouroBonds(open && isTesouro)

  useEffect(() => {
    if (open) {
      if (editing) {
        setName(editing.name)
        setAssetClass((editing.assetClass as RfAssetClass) ?? 'cdb')
        setAmount(((editing.investedAmount ?? 0) / 100).toFixed(2).replace('.', ','))
        setApplicationDate(editing.applicationDate ?? new Date().toISOString().slice(0, 10))
        setMaturityDate(editing.maturityDate ?? '')
        setRateType((editing.rateType as RateType) ?? 'pos_cdi')
        setRateValue(editing.rateValue !== null ? (editing.rateValue / 100).toString() : '')
        setAccountId(editing.accountId ?? '')
        setBondType(editing.bondType ?? '')
        setBondQuantity(editing.bondQuantity ? String(editing.bondQuantity).replace('.', ',') : '')
      } else {
        setName(''); setAssetClass('cdb'); setAmount(''); setMaturityDate(''); setRateType('pos_cdi'); setRateValue(''); setAccountId('')
        setBondType(''); setBondQuantity('')
        setApplicationDate(new Date().toISOString().slice(0, 10))
      }
      setError('')
    }
  }, [open, editing])

  if (!open) return null

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!name.trim()) { setError('Informe o nome.'); return }
    const cents = brlToCents(amount)
    if (!cents) { setError('Valor aplicado inválido.'); return }
    const rate = Number(rateValue.replace(',', '.'))
    if (isNaN(rate) || rate <= 0) { setError('Taxa inválida.'); return }

    const payload = {
      name: name.trim(),
      assetClass,
      investedAmount: cents,
      applicationDate,
      maturityDate: maturityDate || null,
      rateType,
      rateValue: Math.round(rate * 100), // % → % * 100
      accountId: accountId || null,
      bondType: isTesouro && bondType ? bondType : null,
      bondQuantity: isTesouro && bondQuantity ? Number(bondQuantity.replace(',', '.')) || null : null,
    }
    if (payload.bondType && !payload.maturityDate) { setError('Informe o vencimento do título.'); return }

    try {
      if (isEdit && editing) {
        await updateMutation.mutateAsync({ id: editing.id, payload })
      } else {
        await createMutation.mutateAsync(payload)
      }
      onClose()
    } catch {
      setError(isEdit ? 'Erro ao atualizar.' : 'Erro ao cadastrar.')
    }
  }

  function pickBond(key: string) {
    const b = (bonds ?? []).find((x) => `${x.bondType}|${x.maturityDate}` === key)
    if (!b) { setBondType(''); return }
    setBondType(b.bondType)
    setMaturityDate(b.maturityDate)
    const year = b.maturityDate.slice(0, 4)
    if (!name.trim()) setName(`${b.bondType} ${year}`)
    if (/selic/i.test(b.bondType)) { setRateType('pos_cdi'); if (!rateValue) setRateValue('100') }
    else if (/ipca|renda\+|educa\+/i.test(b.bondType)) { setRateType('ipca_mais'); if (!rateValue && b.buyRate) setRateValue(String(b.buyRate).replace('.', ',')) }
    else if (/prefixado/i.test(b.bondType)) { setRateType('prefixado'); if (!rateValue && b.buyRate) setRateValue(String(b.buyRate).replace('.', ',')) }
  }

  const currentRateHint = RATE_TYPES.find((r) => r.value === rateType)?.hint

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">{isEdit ? 'Editar renda fixa' : 'Nova renda fixa'}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="h-5 w-5" /></button>
        </div>

        {error && <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium">Nome</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: CDB Banco XP"
              className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">Tipo</label>
            <div className="grid grid-cols-3 gap-1.5">
              {ASSET_CLASSES.map((ac) => (
                <button key={ac.value} type="button" onClick={() => setAssetClass(ac.value)}
                  className={`rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                    assetClass === ac.value ? 'border-violet-500 bg-violet-50 text-violet-700' : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}>
                  {ac.label}
                </button>
              ))}
            </div>
          </div>

          {isTesouro && (
            <div className="rounded-xl border border-violet-100 bg-violet-50/50 p-3 space-y-2">
              <p className="text-[11px] text-violet-700">Escolha o título e a quantidade para usar o preço oficial do Tesouro Direto (atualizado todo dia útil). Sem isso, o valor é estimado pela taxa.</p>
              {(bonds ?? []).length > 0 ? (
                <select value={bondType ? `${bondType}|${maturityDate}` : ''} onChange={(e) => pickBond(e.target.value)}
                  className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm">
                  <option value="">Escolha o título…</option>
                  {bondType && !(bonds ?? []).some((b) => b.bondType === bondType && b.maturityDate === maturityDate) && (
                    <option value={`${bondType}|${maturityDate}`}>{bondType} {maturityDate.slice(0, 4)}</option>
                  )}
                  {(bonds ?? []).map((b) => (
                    <option key={`${b.bondType}|${b.maturityDate}`} value={`${b.bondType}|${b.maturityDate}`}>
                      {b.bondType} {b.maturityDate.slice(0, 4)} · {b.basePrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </option>
                  ))}
                </select>
              ) : (
                <input value={bondType} onChange={(e) => setBondType(e.target.value)} placeholder={bondsLoading ? 'Carregando títulos…' : 'Nome do título, ex.: Tesouro IPCA+'}
                  className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm" />
              )}
              <input value={bondQuantity} onChange={(e) => setBondQuantity(e.target.value)} inputMode="decimal" placeholder="Quantidade de títulos (ex.: 1,25)"
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm" />
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium">Valor aplicado (R$)</label>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00"
              className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">Rentabilidade</label>
            <div className="grid grid-cols-3 gap-1.5 mb-2">
              {RATE_TYPES.map((rt) => (
                <button key={rt.value} type="button" onClick={() => setRateType(rt.value)}
                  className={`rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                    rateType === rt.value ? 'border-violet-500 bg-violet-50 text-violet-700' : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}>
                  {rt.label}
                </button>
              ))}
            </div>
            <input value={rateValue} onChange={(e) => setRateValue(e.target.value)} inputMode="decimal" placeholder={currentRateHint}
              className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
            <p className="mt-1 text-[11px] text-gray-400">{currentRateHint}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-sm font-medium">Aplicação</label>
              <input type="date" value={applicationDate} onChange={(e) => setApplicationDate(e.target.value)}
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Vencimento</label>
              <input type="date" value={maturityDate} onChange={(e) => setMaturityDate(e.target.value)}
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
            </div>
          </div>

          {(accounts ?? []).length > 0 && (
            <div>
              <label className="mb-1 block text-sm font-medium">Conta / corretora <span className="text-[10px] font-normal text-gray-400">(opcional)</span></label>
              <AccountSelect
                accounts={accounts ?? []}
                value={accountId}
                onChange={setAccountId}
                emptyLabel="Não vincular"
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50">Cancelar</button>
            <button type="submit" disabled={createMutation.isPending || updateMutation.isPending} className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50">
              {(createMutation.isPending || updateMutation.isPending) ? 'Salvando...' : isEdit ? 'Salvar' : 'Adicionar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
