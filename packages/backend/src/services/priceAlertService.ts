/**
 * Alertas de preço: "me avise quando PETR4 passar de R$ 40" ou "cair abaixo de R$ 30".
 * O agendador confere as cotações (gratuitas, ~15 min de atraso) a cada 30 minutos
 * e manda a mensagem pelo Telegram. Cada alerta dispara uma vez e fica desligado;
 * dá para religar.
 */
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '../db/index.js'
import { investments, priceAlerts, type Investment, type PriceAlert } from '../db/schema.js'
import { getQuotes, getGenericQuotes } from './quoteService.js'
import { makeError } from '../lib/errors.js'

const GENERIC_CLASSES = new Set(['cripto', 'moeda'])

export interface PriceAlertView {
  id: string
  investmentId: string
  ticker: string | null
  name: string
  direction: 'acima' | 'abaixo'
  targetPrice: number
  active: boolean
  triggeredAt: string | null
  triggeredPrice: number | null
  currentPrice: number | null
}

/** Cotação atual em centavos de cada ativo (por id). */
async function currentPrices(invs: Investment[]): Promise<Map<string, number>> {
  const b3 = invs.filter((i) => i.ticker && !GENERIC_CLASSES.has(i.assetClass ?? ''))
  const gen = invs.filter((i) => i.ticker && GENERIC_CLASSES.has(i.assetClass ?? ''))
  const [qb3, qgen] = await Promise.all([
    b3.length ? getQuotes(b3.map((i) => i.ticker!)) : Promise.resolve(new Map()),
    gen.length ? getGenericQuotes(gen.map((i) => i.ticker!)) : Promise.resolve(new Map()),
  ])
  const out = new Map<string, number>()
  for (const i of b3) {
    const q = qb3.get(i.ticker!)
    if (q?.price) out.set(i.id, Math.round(q.price * 100))
  }
  for (const i of gen) {
    const q = qgen.get(i.ticker!)
    if (q?.price) out.set(i.id, Math.round(q.price * 100))
  }
  return out
}

/** Diz se o alerta foi atingido com este preço. */
export function isTriggered(direction: string, target: number, price: number): boolean {
  return direction === 'acima' ? price >= target : price <= target
}

function toView(a: PriceAlert, inv: Investment | undefined, price: number | null): PriceAlertView {
  return {
    id: a.id,
    investmentId: a.investmentId,
    ticker: inv?.ticker ?? null,
    name: inv?.name ?? '',
    direction: a.direction as 'acima' | 'abaixo',
    targetPrice: a.targetPrice,
    active: a.active,
    triggeredAt: a.triggeredAt ? a.triggeredAt.toISOString() : null,
    triggeredPrice: a.triggeredPrice ?? null,
    currentPrice: price,
  }
}

export async function listPriceAlerts(userId: string, withPrices = true): Promise<PriceAlertView[]> {
  const rows = await db.select().from(priceAlerts).where(eq(priceAlerts.userId, userId))
  if (rows.length === 0) return []
  const invs = await db.select().from(investments).where(inArray(investments.id, [...new Set(rows.map((r) => r.investmentId))]))
  const byId = new Map(invs.map((i) => [i.id, i]))
  const prices = withPrices ? await currentPrices(invs).catch(() => new Map<string, number>()) : new Map<string, number>()
  return rows
    .map((r) => toView(r, byId.get(r.investmentId), prices.get(r.investmentId) ?? null))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
}

export async function createPriceAlert(
  userId: string,
  data: { investmentId: string; direction: 'acima' | 'abaixo'; targetPrice: number },
): Promise<PriceAlertView> {
  if (data.direction !== 'acima' && data.direction !== 'abaixo') throw makeError(422, 'VALIDATION_ERROR', 'Escolha acima ou abaixo.')
  if (!Number.isFinite(data.targetPrice) || data.targetPrice <= 0) throw makeError(422, 'VALIDATION_ERROR', 'Informe o preço.')
  const [inv] = await db
    .select()
    .from(investments)
    .where(and(eq(investments.id, data.investmentId), eq(investments.userId, userId)))
    .limit(1)
  if (!inv) throw makeError(404, 'NOT_FOUND', 'Ativo não encontrado.')
  if (inv.type !== 'renda_variavel' || !inv.ticker) throw makeError(422, 'INVALID_TYPE', 'Alertas de preço só valem para ativos com cotação (ações, FIIs, ETFs, cripto).')
  const [row] = await db
    .insert(priceAlerts)
    .values({ userId, investmentId: inv.id, direction: data.direction, targetPrice: Math.round(data.targetPrice) })
    .returning()
  return toView(row, inv, null)
}

/** Religa um alerta que já disparou (ou desliga). */
export async function setPriceAlertActive(userId: string, id: string, active: boolean): Promise<void> {
  const res = await db
    .update(priceAlerts)
    .set(active ? { active: true, triggeredAt: null, triggeredPrice: null } : { active: false })
    .where(and(eq(priceAlerts.id, id), eq(priceAlerts.userId, userId)))
    .returning({ id: priceAlerts.id })
  if (res.length === 0) throw makeError(404, 'NOT_FOUND', 'Alerta não encontrado.')
}

export async function deletePriceAlert(userId: string, id: string): Promise<void> {
  const res = await db
    .delete(priceAlerts)
    .where(and(eq(priceAlerts.id, id), eq(priceAlerts.userId, userId)))
    .returning({ id: priceAlerts.id })
  if (res.length === 0) throw makeError(404, 'NOT_FOUND', 'Alerta não encontrado.')
}

function brl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/**
 * Confere todos os alertas ativos. Para cada um atingido, marca como disparado
 * (só quem marcar primeiro envia) e chama send. Devolve quantos dispararam.
 */
export async function checkPriceAlerts(
  send: (userId: string, text: string) => Promise<boolean>,
  pricesOverride?: Map<string, number>,
): Promise<number> {
  const active = await db.select().from(priceAlerts).where(eq(priceAlerts.active, true))
  if (active.length === 0) return 0
  const invs = await db.select().from(investments).where(inArray(investments.id, [...new Set(active.map((a) => a.investmentId))]))
  const byId = new Map(invs.map((i) => [i.id, i]))
  const prices = pricesOverride ?? (await currentPrices(invs))
  let fired = 0
  for (const a of active) {
    const price = prices.get(a.investmentId)
    if (price === undefined || !isTriggered(a.direction, a.targetPrice, price)) continue
    const claimed = await db
      .update(priceAlerts)
      .set({ active: false, triggeredAt: new Date(), triggeredPrice: price })
      .where(and(eq(priceAlerts.id, a.id), eq(priceAlerts.active, true)))
      .returning({ id: priceAlerts.id })
    if (claimed.length === 0) continue
    fired++
    const inv = byId.get(a.investmentId)
    const label = inv?.ticker ?? inv?.name ?? 'Ativo'
    const verb = a.direction === 'acima' ? 'subiu para' : 'caiu para'
    await send(a.userId, `📈 *Alerta de preço*\n${label} ${verb} ${brl(price)} (seu alvo: ${a.direction} de ${brl(a.targetPrice)}).`).catch(() => false)
  }
  return fired
}
