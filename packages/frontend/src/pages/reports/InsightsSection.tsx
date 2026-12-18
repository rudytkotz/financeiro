import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Sankey, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'
import { api } from '@/lib/api'
import MonthPicker, { currentMonth } from '@/components/MonthPicker'
import type { InsightsResult } from '@financeiro/shared'

function fmt(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const INCOME_COLOR = '#10b981'
const EXPENSE_COLOR = '#f97316'
const SAVED_COLOR = '#3b82f6'

/** Nós e ligações do diagrama: receitas → "Receitas" → despesas (+ sobra). */
function buildSankey(flow: InsightsResult['flow']) {
  const nodes: { name: string; color: string }[] = []
  const links: { source: number; target: number; value: number }[] = []
  const hub = () => nodes.findIndex((n) => n.name === 'Receitas')
  const incomes = flow.incomes.length > 0 ? flow.incomes : []
  for (const i of incomes) nodes.push({ name: i.name, color: INCOME_COLOR })
  nodes.push({ name: 'Receitas', color: INCOME_COLOR })
  incomes.forEach((i, idx) => links.push({ source: idx, target: hub(), value: i.amount / 100 }))
  // Se gastou mais do que recebeu, a diferença entra como "Saiu do saldo"
  if (flow.saved < 0) {
    nodes.push({ name: 'Saiu do saldo', color: '#ef4444' })
    links.push({ source: nodes.length - 1, target: hub(), value: -flow.saved / 100 })
  }
  for (const e of flow.expenses) {
    nodes.push({ name: e.name, color: EXPENSE_COLOR })
    links.push({ source: hub(), target: nodes.length - 1, value: e.amount / 100 })
  }
  if (flow.saved > 0) {
    nodes.push({ name: 'Sobrou', color: SAVED_COLOR })
    links.push({ source: hub(), target: nodes.length - 1, value: flow.saved / 100 })
  }
  return { nodes, links }
}

function SankeyNode(props: { x: number; y: number; width: number; height: number; index: number; payload: { name: string; color: string; value: number } }) {
  const { x, y, width, height, payload } = props
  const leftSide = x < 200
  return (
    <g>
      <rect x={x} y={y} width={width} height={Math.max(height, 1)} fill={payload.color} rx={2} />
      <text x={leftSide ? x + width + 6 : x - 6} y={y + height / 2} textAnchor={leftSide ? 'start' : 'end'} dominantBaseline="middle" fontSize={11} fill="#374151">
        {payload.name} · {(payload.value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}
      </text>
    </g>
  )
}

export default function InsightsSection() {
  const [month, setMonth] = useState(currentMonth)
  const { data, isLoading } = useQuery<InsightsResult>({
    queryKey: ['analytics', 'insights', month],
    queryFn: async () => (await api.get('/api/analytics/insights', { params: { month } })).data,
  })

  const sankey = data ? buildSankey(data.flow) : null
  const maxWeekday = Math.max(...(data?.weekdays ?? []).map((w) => w.average), 0)

  return (
    <div className="space-y-4">
      <MonthPicker value={month} onChange={setMonth} />
      {isLoading || !data ? (
        <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" /></div>
      ) : (
        <>
          <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-gray-700">Para onde foi o dinheiro</h2>
              <span className={`text-xs font-semibold ${data.flow.saved >= 0 ? 'text-blue-600' : 'text-red-600'}`}>
                {data.flow.saved >= 0 ? `Sobrou ${fmt(data.flow.saved)}` : `Faltou ${fmt(-data.flow.saved)}`}
              </span>
            </div>
            {sankey && sankey.links.length > 0 && data.flow.totalExpenses + data.flow.totalIncome > 0 ? (
              <ResponsiveContainer width="100%" height={Math.max(260, sankey.nodes.length * 32)}>
                <Sankey
                  data={sankey}
                  nodePadding={18}
                  nodeWidth={10}
                  margin={{ left: 10, right: 10, top: 10, bottom: 10 }}
                  link={{ stroke: '#cbd5e1', strokeOpacity: 0.5 }}
                  node={SankeyNode as never}
                >
                  <Tooltip formatter={(v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} />
                </Sankey>
              </ResponsiveContainer>
            ) : (
              <p className="py-8 text-center text-sm text-gray-400">Sem receitas e despesas neste mês.</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-gray-700">{data.yearOverYear.currentYear} contra {data.yearOverYear.previousYear} ({data.yearOverYear.period})</h2>
              <p className="mt-1 text-xs text-gray-500">
                Total: {fmt(data.yearOverYear.totalCurrent)} vs {fmt(data.yearOverYear.totalPrevious)}
              </p>
              <ul className="mt-3 space-y-1.5">
                {data.yearOverYear.categories.slice(0, 10).map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-gray-700">{c.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-gray-400">{fmt(c.previous)}</span>
                      <span className="font-semibold text-gray-800">{fmt(c.current)}</span>
                      {c.changePct !== null && (
                        <span className={`w-14 text-right font-medium ${c.changePct > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                          {c.changePct > 0 ? '▲' : '▼'} {Math.abs(c.changePct).toLocaleString('pt-BR')}%
                        </span>
                      )}
                    </span>
                  </li>
                ))}
                {data.yearOverYear.categories.length === 0 && <li className="text-xs text-gray-400">Sem dados.</li>}
              </ul>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-gray-700">Maiores gastos do mês</h2>
              <ul className="mt-3 space-y-1.5">
                {data.topExpenses.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0">
                      <span className="block truncate text-gray-800">{t.description}</span>
                      <span className="text-[10px] text-gray-400">{t.date.split('-').reverse().join('/')} · {t.categoryName ?? 'Sem categoria'}</span>
                    </span>
                    <span className="shrink-0 font-semibold text-gray-900">{fmt(t.amount)}</span>
                  </li>
                ))}
                {data.topExpenses.length === 0 && <li className="text-xs text-gray-400">Sem gastos.</li>}
              </ul>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-gray-700">Média por dia da semana</h2>
              <p className="mt-1 text-[11px] text-gray-400">Últimos 3 meses, pela data do gasto</p>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={data.weekdays.map((w) => ({ dia: w.label.slice(0, 3), valor: w.average / 100 }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="dia" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} />
                  <Bar dataKey="valor" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              {maxWeekday > 0 && (
                <p className="text-[11px] text-gray-500">Você gasta mais às {data.weekdays.reduce((a, b) => (b.average > a.average ? b : a)).label.toLowerCase()}s.</p>
              )}
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-gray-700">Gastos por tag</h2>
              {data.tags.length === 0 ? (
                <p className="mt-3 text-xs text-gray-400">Nenhum gasto com tag neste mês. Use o campo Tags no lançamento (ex: viagem, reforma).</p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {data.tags.map((t) => (
                    <li key={t.tag} className="flex items-center justify-between text-xs">
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">#{t.tag}</span>
                      <span className="text-gray-500">{t.count}× · <span className="font-semibold text-gray-900">{fmt(t.amount)}</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
