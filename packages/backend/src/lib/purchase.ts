import { createHash } from 'node:crypto'

/**
 * Desloca um mês YYYY-MM em `offset` meses (positivo ou negativo).
 */
export function offsetMonth(yearMonth: string, offset: number): string {
  const [year, month] = yearMonth.split('-').map(Number)
  const zero = year * 12 + (month - 1) + offset
  const y = Math.floor(zero / 12)
  const m = zero - y * 12 + 1
  return `${y}-${String(m).padStart(2, '0')}`
}

/**
 * Identificador determinístico de uma compra parcelada importada.
 *
 * Todas as parcelas da mesma compra (a da fatura e as geradas para outros
 * meses, inclusive em importações futuras) chegam ao mesmo id. A fórmula é a
 * mesma usada no backfill da migration 0025 — não altere uma sem a outra.
 *
 * @param startMonth mês (YYYY-MM) da 1ª parcela
 */
export function computePurchaseId(
  userId: string | null | undefined,
  description: string,
  installmentTotal: number,
  amount: number,
  startMonth: string,
): string {
  const key = `${userId ?? ''}|${description}|${installmentTotal}|${amount}|${startMonth}`
  const hex = createHash('md5').update(key, 'utf8').digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * purchaseId de uma parcela importada, dado o mês de referência em que ela cai.
 * Retorna null para lançamentos sem parcelamento.
 */
export function purchaseIdForInstallment(
  userId: string | null | undefined,
  t: { description: string; amount: number; installmentCurrent?: number | null; installmentTotal?: number | null },
  referenceMonth: string,
): string | null {
  if (!t.installmentCurrent || !t.installmentTotal || t.installmentTotal <= 1) return null
  const startMonth = offsetMonth(referenceMonth, -(t.installmentCurrent - 1))
  return computePurchaseId(userId, t.description, t.installmentTotal, t.amount, startMonth)
}
