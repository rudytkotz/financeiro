import { eq, and, asc, desc } from 'drizzle-orm'
import { db } from '../db/index.js'
import { currentMonthISO } from '../lib/dates.js'
import { investments, investmentDividends, portfolioSnapshots, allocationTargets } from '../db/schema.js'
import type { InvestmentDividend, PortfolioSnapshot, AllocationTarget } from '../db/schema.js'
import { getRvPositions, getPortfolioSummary, type RvPosition } from './investmentService.js'
import { getRfPositions, roundQty } from './investmentService.js'
import { getDividendHistory } from './quoteService.js'
import { makeError, type ServiceError } from '../lib/errors.js'

export type { ServiceError }

// ---------------------------------------------------------------------------
// Proventos (dividendos / JCP / rendimentos)
// ---------------------------------------------------------------------------

export interface CreateDividendData {
  investmentId: string
  kind?: 'dividendo' | 'jcp' | 'rendimento'
  amount: number   // centavos (total recebido)
  date: string
}

export async function addDividend(data: CreateDividendData, userId: string): Promise<InvestmentDividend> {
  const [inv] = await db
    .select({ id: investments.id })
    .from(investments)
    .where(and(eq(investments.id, data.investmentId), eq(investments.userId, userId)))
    .limit(1)
  if (!inv) throw makeError(404, 'NOT_FOUND', 'Investimento não encontrado.')
  if (!data.amount || data.amount <= 0) throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser maior que zero.')
  if (!data.date) throw makeError(422, 'VALIDATION_ERROR', 'A data é obrigatória.')

  const [created] = await db
    .insert(investmentDividends)
    .values({
      investmentId: data.investmentId,
      kind: data.kind ?? 'dividendo',
      amount: data.amount,
      date: data.date,
      userId,
    })
    .returning()
  return created
}

export async function deleteDividend(id: string, userId: string): Promise<void> {
  const [div] = await db
    .select({ id: investmentDividends.id })
    .from(investmentDividends)
    .where(and(eq(investmentDividends.id, id), eq(investmentDividends.userId, userId)))
    .limit(1)
  if (!div) throw makeError(404, 'NOT_FOUND', 'Provento não encontrado.')
  await db.delete(investmentDividends).where(and(eq(investmentDividends.id, id), eq(investmentDividends.userId, userId)))
}

export interface UpdateDividendData {
  kind?: 'dividendo' | 'jcp' | 'rendimento'
  amount?: number
  date?: string
}

export async function updateDividend(id: string, data: UpdateDividendData, userId: string): Promise<InvestmentDividend> {
  const [div] = await db
    .select()
    .from(investmentDividends)
    .where(and(eq(investmentDividends.id, id), eq(investmentDividends.userId, userId)))
    .limit(1)
  if (!div) throw makeError(404, 'NOT_FOUND', 'Provento não encontrado.')

  const updates: Record<string, unknown> = {}
  if (data.kind !== undefined) updates.kind = data.kind
  if (data.amount !== undefined) {
    if (!data.amount || data.amount <= 0) throw makeError(422, 'VALIDATION_ERROR', 'O valor deve ser maior que zero.')
    updates.amount = data.amount
  }
  if (data.date !== undefined) {
    if (!data.date) throw makeError(422, 'VALIDATION_ERROR', 'A data é obrigatória.')
    updates.date = data.date
  }

  const [updated] = await db
    .update(investmentDividends)
    .set(updates)
    .where(and(eq(investmentDividends.id, id), eq(investmentDividends.userId, userId)))
    .returning()
  return updated
}

export interface DividendSummary {
  dividends: Array<InvestmentDividend & { investmentName: string; ticker: string | null }>
  totalReceived: number           // centavos (todos)
  totalLast12m: number            // centavos (últimos 12 meses)
  byMonth: Array<{ month: string; amount: number }>  // últimos 12 meses
  portfolioYield: number          // dividend yield da carteira (% últimos 12m / valor atual)
  yieldOnCost: number             // yield on cost (% últimos 12m / total investido)
}

export async function getDividendSummary(userId: string): Promise<DividendSummary> {
  const rows = await db
    .select({
      id: investmentDividends.id,
      investmentId: investmentDividends.investmentId,
      kind: investmentDividends.kind,
      amount: investmentDividends.amount,
      date: investmentDividends.date,
      createdAt: investmentDividends.createdAt,
      userId: investmentDividends.userId,
      investmentName: investments.name,
      ticker: investments.ticker,
    })
    .from(investmentDividends)
    .innerJoin(investments, eq(investmentDividends.investmentId, investments.id))
    .where(eq(investmentDividends.userId, userId))
    .orderBy(desc(investmentDividends.date))

  const totalReceived = rows.reduce((s, r) => s + r.amount, 0)

  // Últimos 12 meses
  const now = new Date()
  const cutoff = new Date(now.getFullYear(), now.getMonth() - 11, 1).toISOString().slice(0, 10)
  const last12 = rows.filter((r) => r.date >= cutoff)
  const totalLast12m = last12.reduce((s, r) => s + r.amount, 0)

  // Agrupar por mês (últimos 12)
  const byMonthMap = new Map<string, number>()
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    byMonthMap.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, 0)
  }
  for (const r of last12) {
    const m = r.date.substring(0, 7)
    if (byMonthMap.has(m)) byMonthMap.set(m, (byMonthMap.get(m) ?? 0) + r.amount)
  }
  const byMonth = [...byMonthMap.entries()].map(([month, amount]) => ({ month, amount }))

  // Yields — precisam do valor atual e investido da carteira
  const summary = await getPortfolioSummary(userId)
  const portfolioYield = summary.totalCurrent > 0 ? Math.round((totalLast12m / summary.totalCurrent) * 10000) / 100 : 0
  const yieldOnCost = summary.totalInvested > 0 ? Math.round((totalLast12m / summary.totalInvested) * 10000) / 100 : 0

  return {
    dividends: rows as DividendSummary['dividends'],
    totalReceived,
    totalLast12m,
    byMonth,
    portfolioYield,
    yieldOnCost,
  }
}

// ---------------------------------------------------------------------------
// Projeção de proventos futuros (via histórico do Yahoo) + calendário
// ---------------------------------------------------------------------------

export interface DividendForecastItem {
  investmentId: string
  ticker: string | null
  name: string
  quantity: number
  // Proventos por cota recebidos nos últimos 12 meses (soma), em reais
  perShareLast12m: number
  // Projeção anual estimada em centavos (perShare * quantidade)
  projectedAnnual: number
  // Projeção mensal média em centavos
  projectedMonthly: number
  // Yield on cost projetado (%) do ativo
  projectedYieldOnCost: number
}

export interface DividendForecast {
  items: DividendForecastItem[]
  totalProjectedAnnual: number     // centavos
  totalProjectedMonthly: number    // centavos
  projectedYieldOnCost: number     // % sobre o total investido
  // Calendário estimado: mês (MM) → centavos previstos, baseado nos meses
  // em que o ativo pagou nos últimos 12 meses
  calendar: Array<{ monthLabel: string; amount: number }>
  hasData: boolean
}

const MONTH_LABELS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

/**
 * Projeta os proventos dos próximos 12 meses com base no histórico de
 * dividendos do Yahoo (valor por cota) e na quantidade atual em carteira.
 *
 * Para cada ativo RV com posição:
 *  - busca os dividendos por cota dos últimos 12 meses no Yahoo
 *  - projeta o total anual = soma(por cota 12m) * quantidade
 *  - distribui no calendário pelos meses em que houve pagamento
 *
 * Ativos sem histórico no Yahoo (ou sem ticker) são ignorados na projeção.
 */
export async function getDividendForecast(userId: string): Promise<DividendForecast> {
  const positions = await getRvPositions(userId)
  const active = positions.filter((p) => p.quantity > 0 && p.investment.ticker)

  if (active.length === 0) {
    return {
      items: [],
      totalProjectedAnnual: 0,
      totalProjectedMonthly: 0,
      projectedYieldOnCost: 0,
      calendar: MONTH_LABELS.map((monthLabel) => ({ monthLabel, amount: 0 })),
      hasData: false,
    }
  }

  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - 1)
  const cutoffStr = cutoff.toISOString().slice(0, 10)

  // Busca o histórico de cada ativo no Yahoo (em paralelo)
  const histories = await Promise.all(
    active.map(async (pos) => ({
      pos,
      events: await getDividendHistory(pos.investment.ticker!),
    })),
  )

  const items: DividendForecastItem[] = []
  const calendarCents = new Array(12).fill(0)
  let totalInvested = 0

  for (const { pos, events } of histories) {
    totalInvested += pos.investedTotal
    // Eventos dos últimos 12 meses
    const recent = events.filter((e) => e.date >= cutoffStr)
    if (recent.length === 0) continue

    const perShareLast12m = recent.reduce((s, e) => s + e.amount, 0) // reais por cota
    const projectedAnnual = Math.round(perShareLast12m * 100 * pos.quantity) // centavos
    const projectedMonthly = Math.round(projectedAnnual / 12)
    const projectedYieldOnCost = pos.investedTotal > 0
      ? Math.round((projectedAnnual / pos.investedTotal) * 10000) / 100
      : 0

    items.push({
      investmentId: pos.investment.id,
      ticker: pos.investment.ticker,
      name: pos.investment.name,
      quantity: pos.quantity,
      perShareLast12m: Math.round(perShareLast12m * 100) / 100,
      projectedAnnual,
      projectedMonthly,
      projectedYieldOnCost,
    })

    // Distribui no calendário pelos meses em que pagou (repete no próximo ciclo)
    for (const e of recent) {
      const monthIdx = parseInt(e.date.substring(5, 7), 10) - 1
      if (monthIdx >= 0 && monthIdx < 12) {
        calendarCents[monthIdx] += Math.round(e.amount * 100 * pos.quantity)
      }
    }
  }

  items.sort((a, b) => b.projectedAnnual - a.projectedAnnual)

  const totalProjectedAnnual = items.reduce((s, it) => s + it.projectedAnnual, 0)
  const totalProjectedMonthly = Math.round(totalProjectedAnnual / 12)
  const projectedYieldOnCost = totalInvested > 0
    ? Math.round((totalProjectedAnnual / totalInvested) * 10000) / 100
    : 0

  return {
    items,
    totalProjectedAnnual,
    totalProjectedMonthly,
    projectedYieldOnCost,
    calendar: MONTH_LABELS.map((monthLabel, i) => ({ monthLabel, amount: calendarCents[i] })),
    hasData: items.length > 0,
  }
}

// ---------------------------------------------------------------------------
// Alertas de vencimento (renda fixa)
// ---------------------------------------------------------------------------

export interface MaturityAlert {
  investmentId: string
  name: string
  maturityDate: string
  daysUntil: number
  investedAmount: number
}

/**
 * Retorna ativos de RF vencendo nos próximos N dias (padrão 60).
 */
export async function getMaturityAlerts(userId: string, withinDays = 60): Promise<MaturityAlert[]> {
  const rfInvestments = await db
    .select()
    .from(investments)
    .where(and(eq(investments.userId, userId), eq(investments.type, 'renda_fixa')))

  const today = new Date()
  const alerts: MaturityAlert[] = []

  for (const inv of rfInvestments) {
    if (!inv.maturityDate) continue
    const maturity = new Date(inv.maturityDate + 'T00:00:00')
    const daysUntil = Math.ceil((maturity.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
    if (daysUntil >= 0 && daysUntil <= withinDays) {
      alerts.push({
        investmentId: inv.id,
        name: inv.name,
        maturityDate: inv.maturityDate,
        daysUntil,
        investedAmount: inv.investedAmount ?? 0,
      })
    }
  }

  return alerts.sort((a, b) => a.daysUntil - b.daysUntil)
}

// ---------------------------------------------------------------------------
// Snapshots mensais do patrimônio
// ---------------------------------------------------------------------------

/**
 * Grava (ou atualiza) o snapshot do mês corrente com o estado atual da carteira.
 * Idempotente — um snapshot por mês. Chamado ao abrir a página de investimentos.
 */
export async function recordSnapshot(userId: string): Promise<void> {
  const summary = await getPortfolioSummary(userId)
  // Só grava se houver patrimônio
  if (summary.totalCurrent <= 0 && summary.totalInvested <= 0) return

  const month = currentMonthISO()

  await db
    .insert(portfolioSnapshots)
    .values({
      month,
      totalInvested: summary.totalInvested,
      totalCurrent: summary.totalCurrent,
      rendaVariavel: summary.rendaVariavelTotal,
      rendaFixa: summary.rendaFixaTotal,
      userId,
    })
    .onConflictDoUpdate({
      target: [portfolioSnapshots.month, portfolioSnapshots.userId],
      set: {
        totalInvested: summary.totalInvested,
        totalCurrent: summary.totalCurrent,
        rendaVariavel: summary.rendaVariavelTotal,
        rendaFixa: summary.rendaFixaTotal,
      },
    })
}

export async function getSnapshots(userId: string): Promise<PortfolioSnapshot[]> {
  return db
    .select()
    .from(portfolioSnapshots)
    .where(eq(portfolioSnapshots.userId, userId))
    .orderBy(asc(portfolioSnapshots.month))
}

// ---------------------------------------------------------------------------
// Rebalanceamento — metas de alocação
// ---------------------------------------------------------------------------

export async function getAllocationTargets(userId: string): Promise<AllocationTarget[]> {
  return db
    .select()
    .from(allocationTargets)
    .where(eq(allocationTargets.userId, userId))
}

export interface SetTargetData {
  assetClass: string
  targetPct: number  // % * 100
}

/**
 * Define/atualiza as metas de alocação (substitui todas de uma vez).
 */
export async function setAllocationTargets(targets: SetTargetData[], userId: string): Promise<AllocationTarget[]> {
  const total = targets.reduce((s, t) => s + t.targetPct, 0)
  if (total > 10000) throw makeError(422, 'VALIDATION_ERROR', 'A soma das metas não pode ultrapassar 100%.')

  // Apagar as atuais e inserir as novas
  await db.delete(allocationTargets).where(eq(allocationTargets.userId, userId))
  if (targets.length > 0) {
    await db.insert(allocationTargets).values(
      targets
        .filter((t) => t.targetPct > 0)
        .map((t) => ({ assetClass: t.assetClass, targetPct: t.targetPct, userId }))
    )
  }
  return getAllocationTargets(userId)
}

export interface RebalanceRow {
  assetClass: string
  currentValue: number   // centavos
  currentPct: number
  targetPct: number
  diffPct: number        // atual - alvo
  suggestedAmount: number // centavos a aportar (+) ou resgatar (-) para atingir alvo
}

/**
 * Calcula o desvio da carteira em relação às metas e sugere aportes.
 */
export async function getRebalance(userId: string): Promise<RebalanceRow[]> {
  const [targets, rvPositions, rfPositions] = await Promise.all([
    getAllocationTargets(userId),
    getRvPositions(userId),
    getRfPositions(userId),
  ])

  if (targets.length === 0) return []

  // Valor atual por classe
  const byClass = new Map<string, number>()
  for (const pos of rvPositions as RvPosition[]) {
    if (pos.quantity <= 0) continue
    const cls = pos.investment.assetClass ?? 'outro'
    byClass.set(cls, (byClass.get(cls) ?? 0) + (pos.currentvalueTotal ?? pos.investedTotal))
  }
  let rfTotal = 0
  for (const pos of rfPositions) rfTotal += pos.currentValue
  if (rfTotal > 0) byClass.set('renda_fixa', rfTotal)

  const totalValue = [...byClass.values()].reduce((s, v) => s + v, 0)
  if (totalValue <= 0) return []

  return targets.map((t) => {
    const currentValue = byClass.get(t.assetClass) ?? 0
    const currentPct = Math.round((currentValue / totalValue) * 10000) / 100
    const targetPct = t.targetPct / 100
    const targetValue = Math.round((targetPct / 100) * totalValue)
    const suggestedAmount = targetValue - currentValue
    return {
      assetClass: t.assetClass,
      currentValue,
      currentPct,
      targetPct,
      diffPct: Math.round((currentPct - targetPct) * 100) / 100,
      suggestedAmount,
    }
  })
}

// ---------------------------------------------------------------------------
// Imposto de Renda — apuração de lucro/prejuízo em vendas
// ---------------------------------------------------------------------------

import { investmentTransactions } from '../db/schema.js'
import type { InvestmentTransaction } from '../db/schema.js'

export interface TaxMonthRow {
  month: string            // YYYY-MM
  assetClass: string       // 'acao' | 'fii' | 'etf' | 'bdr'
  salesTotal: number       // centavos vendidos no mês
  profit: number           // centavos de lucro (pode ser negativo)
  exempt: boolean          // se isento (ações até 20k)
  lossUsed: number         // prejuízo de meses anteriores abatido aqui (centavos)
  taxableProfit: number    // centavos sobre os quais incide imposto
  taxRate: number          // alíquota % (15 ou 20)
  taxDue: number           // centavos de imposto devido
  lossCarry: number        // prejuízo acumulado do grupo depois deste mês (centavos, >= 0)
}

export interface TaxReport {
  year: number
  rows: TaxMonthRow[]
  totalTaxDue: number
  totalProfit: number
  totalExemptProfit: number
  /** Prejuízo a compensar no fim do ano: ações/ETF/BDR juntos, FII separado. */
  carryForward: { comum: number; fii: number }
}

// Alíquota por classe de ativo
function taxRateFor(assetClass: string): number {
  if (assetClass === 'fii') return 20
  return 15 // ações, etf, bdr, outros
}

/** Grupo de compensação de prejuízo: FII só com FII; ações, ETF e BDR entre si. */
export function lossBucket(assetClass: string): 'fii' | 'comum' {
  return assetClass === 'fii' ? 'fii' : 'comum'
}

export interface SaleAgg { month: string; assetClass: string; salesTotal: number; profit: number }

const EXEMPTION_LIMIT = 2_000_000 // R$ 20.000 em centavos

/**
 * Monta as linhas mês a mês desde a primeira venda, levando o prejuízo para os
 * meses seguintes (regra da Receita para swing trade):
 *  - ações vendidas até R$ 20 mil no mês: lucro isento (não consome prejuízo);
 *    o prejuízo desses meses entra no acumulado;
 *  - prejuízo de ações/ETF/BDR abate lucro tributável de ações/ETF/BDR;
 *    prejuízo de FII só abate lucro de FII.
 */
export function buildTaxRows(sales: SaleAgg[]): { rows: TaxMonthRow[]; carry: { comum: number; fii: number } } {
  const stockSalesByMonth = new Map<string, number>()
  for (const s of sales) {
    if (s.assetClass === 'acao') stockSalesByMonth.set(s.month, (stockSalesByMonth.get(s.month) ?? 0) + s.salesTotal)
  }
  // Ordem: mês; dentro do mês, prejuízos antes dos lucros
  const ordered = [...sales].sort((a, b) => a.month.localeCompare(b.month) || a.profit - b.profit)
  const carry = { comum: 0, fii: 0 }
  const rows: TaxMonthRow[] = []
  for (const s of ordered) {
    const bucket = lossBucket(s.assetClass)
    const taxRate = taxRateFor(s.assetClass)
    const exempt = s.assetClass === 'acao' && (stockSalesByMonth.get(s.month) ?? 0) <= EXEMPTION_LIMIT
    let lossUsed = 0
    let taxableProfit = 0
    if (s.profit < 0) {
      carry[bucket] += -s.profit
    } else if (!exempt) {
      lossUsed = Math.min(carry[bucket], s.profit)
      carry[bucket] -= lossUsed
      taxableProfit = s.profit - lossUsed
    }
    rows.push({
      month: s.month,
      assetClass: s.assetClass,
      salesTotal: s.salesTotal,
      profit: s.profit,
      exempt,
      lossUsed,
      taxableProfit,
      taxRate,
      taxDue: Math.round(taxableProfit * (taxRate / 100)),
      lossCarry: carry[bucket],
    })
  }
  return { rows, carry }
}

/**
 * Apura o IR sobre vendas de renda variável em um ano (swing trade, pessoa física).
 * Processa todas as operações desde o início (para o preço médio e o prejuízo
 * acumulado de anos anteriores), já considerando desdobramentos e bonificações.
 *
 * LIMITAÇÕES: não trata day trade. É uma ESTIMATIVA de apoio.
 */
export async function getTaxReport(userId: string, year: number): Promise<TaxReport> {
  const rvInvestments = await db
    .select()
    .from(investments)
    .where(and(eq(investments.userId, userId), eq(investments.type, 'renda_variavel')))

  const invById = new Map(rvInvestments.map((i) => [i.id, i]))

  const allTxs = await db
    .select()
    .from(investmentTransactions)
    .where(eq(investmentTransactions.userId, userId))

  const txsByInv = new Map<string, InvestmentTransaction[]>()
  for (const tx of allTxs) {
    if (!invById.has(tx.investmentId)) continue
    const arr = txsByInv.get(tx.investmentId) ?? []
    arr.push(tx)
    txsByInv.set(tx.investmentId, arr)
  }

  const byMonthClass = new Map<string, SaleAgg>()
  for (const [invId, txs] of txsByInv) {
    const assetClass = invById.get(invId)!.assetClass ?? 'acao'
    const ordered = [...txs].sort((a, b) => a.date.localeCompare(b.date))
    let qty = 0
    let totalCost = 0
    for (const tx of ordered) {
      if (tx.operation === 'compra') {
        totalCost += Math.round(tx.quantity * tx.unitPrice) + tx.fees
        qty = roundQty(qty + tx.quantity)
      } else if (tx.operation === 'desdobramento') {
        qty = roundQty(qty * tx.quantity)
      } else if (tx.operation === 'bonificacao') {
        totalCost += Math.round(tx.quantity * tx.unitPrice)
        qty = roundQty(qty + tx.quantity)
      } else {
        if (qty <= 0) continue
        const avgCost = totalCost / qty
        const soldQty = Math.min(tx.quantity, qty)
        const costOfSold = Math.round(avgCost * soldQty)
        const gross = Math.round(soldQty * tx.unitPrice)
        const month = tx.date.substring(0, 7)
        if (month.slice(0, 4) <= String(year)) {
          const key = `${month}|${assetClass}`
          const acc = byMonthClass.get(key) ?? { month, assetClass, salesTotal: 0, profit: 0 }
          acc.salesTotal += gross
          acc.profit += gross - tx.fees - costOfSold
          byMonthClass.set(key, acc)
        }
        totalCost -= costOfSold
        qty = roundQty(qty - soldQty)
        if (qty <= 0) { qty = 0; totalCost = 0 }
      }
    }
  }

  const { rows: allRows, carry } = buildTaxRows([...byMonthClass.values()])
  const rows = allRows
    .filter((r) => r.month.startsWith(String(year)))
    .sort((a, b) => a.month.localeCompare(b.month) || a.assetClass.localeCompare(b.assetClass))

  const totalTaxDue = rows.reduce((s, r) => s + r.taxDue, 0)
  const totalProfit = rows.reduce((s, r) => s + r.profit, 0)
  const totalExemptProfit = rows.filter((r) => r.exempt).reduce((s, r) => s + Math.max(0, r.profit), 0)

  return { year, rows, totalTaxDue, totalProfit, totalExemptProfit, carryForward: carry }
}
