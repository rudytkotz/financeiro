import { useState } from 'react'
import { Bell, Trash2, RotateCcw } from 'lucide-react'
import { usePriceAlerts, useCreatePriceAlert, useTogglePriceAlert, useDeletePriceAlert } from '@/hooks/useInvestments'
import type { RvPosition } from '@financeiro/shared'

function fmt(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function toCents(value: string): number | null {
  const n = Number(value.replace(/\s/g, '').replace('R$', '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null
}

/** Alertas de preço: avisa no Telegram quando o ativo passa do preço escolhido. */
export default function PriceAlertsPanel({ positions }: { positions: RvPosition[] }) {
  const { data: alerts } = usePriceAlerts()
  const create = useCreatePriceAlert()
  const toggle = useTogglePriceAlert()
  const remove = useDeletePriceAlert()
  const [open, setOpen] = useState(false)
  const [investmentId, setInvestmentId] = useState('')
  const [direction, setDirection] = useState<'acima' | 'abaixo'>('acima')
  const [price, setPrice] = useState('')

  const withTicker = positions.filter((p) => p.investment.ticker)
  const list = alerts ?? []
  const activeCount = list.filter((a) => a.active).length

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left">
        <Bell className="h-4 w-4 text-amber-500" />
        <span className="text-sm font-semibold text-gray-800">Alertas de preço</span>
        <span className="text-xs text-gray-400">{activeCount > 0 ? `${activeCount} ativo(s)` : 'avise-me no Telegram quando um ativo passar de um preço'}</span>
        <span className="ml-auto text-xs font-medium text-primary">{open ? 'Fechar' : 'Abrir'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <form className="flex flex-wrap gap-2" onSubmit={(e) => {
            e.preventDefault()
            const cents = toCents(price)
            if (!investmentId || !cents) return
            create.mutate({ investmentId, direction, targetPrice: cents }, { onSuccess: () => setPrice('') })
          }}>
            <select value={investmentId} onChange={(e) => setInvestmentId(e.target.value)} className="min-w-[140px] flex-1 rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
              <option value="">Ativo…</option>
              {withTicker.map((p) => (
                <option key={p.investment.id} value={p.investment.id}>
                  {p.investment.ticker}{p.currentPrice ? ` · ${fmt(p.currentPrice)}` : ''}
                </option>
              ))}
            </select>
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'acima' | 'abaixo')} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
              <option value="acima">subir até</option>
              <option value="abaixo">cair até</option>
            </select>
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="Preço R$" className="w-28 rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
            <button type="submit" disabled={create.isPending || !investmentId || !price} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">Criar</button>
          </form>
          <p className="text-[11px] text-gray-400">Conferimos a cada 30 minutos (cotação com atraso de uns 15 minutos). Precisa do Telegram vinculado. No bot, dá para usar /preco PETR4 &gt; 40.</p>
          {list.length > 0 && (
            <ul className="divide-y rounded-lg border text-sm">
              {list.map((a) => (
                <li key={a.id} className={`flex items-center gap-2 px-3 py-2 ${a.active ? '' : 'opacity-60'}`}>
                  <span className="w-16 font-semibold text-gray-800">{a.ticker}</span>
                  <span className="flex-1 text-gray-600">
                    {a.direction === 'acima' ? 'subir até' : 'cair até'} {fmt(a.targetPrice)}
                    {a.currentPrice !== null && <span className="text-xs text-gray-400"> · agora {fmt(a.currentPrice)}</span>}
                    {!a.active && a.triggeredAt && (
                      <span className="ml-1 text-xs text-emerald-600">· avisado em {new Date(a.triggeredAt).toLocaleDateString('pt-BR')}{a.triggeredPrice ? ` a ${fmt(a.triggeredPrice)}` : ''}</span>
                    )}
                  </span>
                  {!a.active && (
                    <button onClick={() => toggle.mutate({ id: a.id, active: true })} title="Religar" className="rounded p-1 text-gray-400 hover:text-primary">
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}
                  <button onClick={() => remove.mutate(a.id)} title="Excluir" className="rounded p-1 text-gray-400 hover:text-red-500">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
