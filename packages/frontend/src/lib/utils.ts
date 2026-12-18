import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Converte a quantidade digitada (aceita vírgula ou ponto como decimal, ex: "0,015")
 * em número. Retorna NaN se inválida.
 */
export function parseQuantity(value: string): number {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(normalized)) return NaN
  return Number(normalized)
}

/**
 * Efeito do lançamento como "saída": positivo = gasto, negativo = entrada.
 * Receitas são gravadas com valor positivo, então têm o sinal invertido aqui;
 * reembolsos já são negativos.
 */
export function outflowAmount(t: { amount: number; kind?: string | null }): number {
  return t.kind === 'receita' ? -t.amount : t.amount
}
