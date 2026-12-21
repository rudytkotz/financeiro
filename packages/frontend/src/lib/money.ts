/**
 * Formatação de dinheiro e o modo "esconder valores" (ícone de olho).
 * Com os valores escondidos, formatBRL devolve "R$ •••••" e os gráficos ficam
 * borrados (classe .hide-values no <html>, ver index.css).
 */
const KEY = 'hide_values'

let hidden = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'
applyClass()

function applyClass() {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('hide-values', hidden)
}

export function valuesHidden(): boolean {
  return hidden
}

export function setValuesHidden(v: boolean) {
  hidden = v
  if (v) localStorage.setItem(KEY, '1')
  else localStorage.removeItem(KEY)
  applyClass()
}

export const HIDDEN_MASK = 'R$ •••••'

/** Centavos → "R$ 1.234,56" (ou a máscara, se os valores estiverem escondidos). */
export function formatBRL(cents: number): string {
  if (hidden) return HIDDEN_MASK
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** Centavos → "1.234,56" sem o símbolo (ou a máscara). */
export function formatBRLShort(cents: number): string {
  if (hidden) return '•••••'
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
