import { sql } from 'drizzle-orm'
import { transactions } from '../db/schema.js'

/**
 * Efeito de uma transação no saldo da conta, como "saída" (positivo reduz o saldo).
 *
 * Convenção de `amount`: despesa > 0, reembolso < 0, ponta de saída de
 * transferência > 0, ponta de entrada < 0 — e RECEITA > 0. Como a receita é
 * uma entrada, o sinal dela precisa ser invertido antes de somar; somar
 * `amount` direto fazia a receita diminuir o saldo.
 *
 * Saldo = saldo inicial - SUM(signedOutflowSql)
 */
export const signedOutflowSql = sql<number>`CASE WHEN ${transactions.kind} = 'receita' THEN -${transactions.amount} ELSE ${transactions.amount} END`

/** Como signedOutflowSql, mas só o que já foi pago (saldo atual). */
export const paidOutflowSql = sql<number>`CASE WHEN ${transactions.paid} THEN (${signedOutflowSql}) ELSE 0 END`

/** Saída líquida do que ainda está a pagar/receber até `untilISO` (inclusive). */
export function pendingOutflowSql(untilISO: string) {
  return sql<number>`CASE WHEN NOT ${transactions.paid} AND ${transactions.date} <= ${untilISO} THEN (${signedOutflowSql}) ELSE 0 END`
}
