/**
 * Interpretação das mensagens de lançamento do bot do Telegram (sem acesso ao
 * banco: fácil de testar).
 *
 * Formato: [forma] valor descrição [extras]
 *   150,50 ifood                → despesa no crédito
 *   pix 800 aluguel @maria      → pix, dependente Maria
 *   +3500 salário               → receita
 *   -50 estorno uber            → reembolso
 *   45 almoço #alimentação      → categoria
 *   45 almoço nubank            → conta/cartão (nome no fim da descrição)
 *   80 mercado ontem | 15/12    → data
 *   1200 tv 10x                 → parcelado
 */
import { normalizeText } from './text.js'

export const PAYMENT_PREFIXES: Record<string, string> = {
  pix: 'pix',
  deb: 'debito',
  debito: 'debito',
  débito: 'debito',
  din: 'dinheiro',
  dinheiro: 'dinheiro',
  cred: 'credito',
  credito: 'credito',
  crédito: 'credito',
}

export interface ParsedMessage {
  kind: 'despesa' | 'receita'
  /** centavos; negativo = reembolso (só despesa) */
  amount: number
  description: string
  /** forma escolhida explicitamente pelo prefixo (null = decidir pela conta) */
  paymentMethod: string | null
  dependentName: string | null
  categoryHint: string | null
  /** id da conta reconhecida no fim da descrição */
  accountId: string | null
  date: string
  installments: number
}

export interface ParseContext {
  today: string // YYYY-MM-DD
  accounts: { id: string; name: string }[]
}

/** "1.234,56" | "1234.56" | "1234" | "R$50" → centavos (null se inválido) */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/^r\$/i, '')
  if (!/^\d[\d.,]*$/.test(s)) return null
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+\.\d{1,2}$/.test(s)) {
    // "150.50": ponto como separador decimal
  } else {
    s = s.replace(/\./g, '')
  }
  const n = Number(s)
  if (!Number.isFinite(n) || n <= 0) return null
  const cents = Math.round(n * 100)
  return cents > 999_999_999 ? null : cents
}

function addDays(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** "ontem", "anteontem", "hoje", "15/12", "15/12/26", "15/12/2026" → YYYY-MM-DD */
export function parseDateToken(token: string, today: string): string | null {
  const t = normalizeText(token)
  if (t === 'hoje') return today
  if (t === 'ontem') return addDays(today, -1)
  if (t === 'anteontem') return addDays(today, -2)
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t)
  if (!m) return null
  const day = Number(m[1])
  const month = Number(m[2])
  let year = m[3] ? Number(m[3]) : Number(today.slice(0, 4))
  if (year < 100) year += 2000
  if (month < 1 || month > 12 || day < 1) return null
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (day > last) return null
  let iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  // Sem ano e no futuro (ex: "28/12" em janeiro) = ano passado
  if (!m[3] && iso > today) iso = `${year - 1}${iso.slice(4)}`
  return iso
}

export function parseMessage(text: string, ctx: ParseContext): ParsedMessage | null {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return null

  let idx = 0
  let paymentMethod: string | null = null
  const prefix = PAYMENT_PREFIXES[parts[0].toLowerCase()]
  if (prefix) {
    paymentMethod = prefix
    idx = 1
  }
  if (parts.length <= idx + 1) return null

  // Valor: "+" = receita, "-" = reembolso
  let amountToken = parts[idx]
  let kind: 'despesa' | 'receita' = 'despesa'
  let sign = 1
  if (amountToken.startsWith('+')) {
    kind = 'receita'
    amountToken = amountToken.slice(1)
  } else if (amountToken.startsWith('-')) {
    sign = -1
    amountToken = amountToken.slice(1)
  }
  const cents = parseAmount(amountToken)
  if (cents == null) return null

  let dependentName: string | null = null
  let categoryHint: string | null = null
  let date = ctx.today
  let installments = 1
  const words: string[] = []

  for (const part of parts.slice(idx + 1)) {
    if (part.startsWith('@') && part.length > 1) {
      dependentName = part.slice(1)
      continue
    }
    if (part.startsWith('#') && part.length > 1) {
      categoryHint = part.slice(1).replace(/_/g, ' ')
      continue
    }
    const inst = /^(\d{1,2})x$/i.exec(part)
    if (inst && Number(inst[1]) >= 2 && Number(inst[1]) <= 24) {
      installments = Number(inst[1])
      continue
    }
    const d = parseDateToken(part, ctx.today)
    if (d) {
      date = d
      continue
    }
    words.push(part)
  }

  // Conta/cartão: nome da conta no fim da descrição (até 3 palavras),
  // opcionalmente precedido de "no"/"na"/"em"
  let accountId: string | null = null
  const byName = new Map(ctx.accounts.map((a) => [normalizeText(a.name), a.id]))
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const tail = normalizeText(words.slice(words.length - k).join(' '))
    const id = byName.get(tail)
    if (id) {
      accountId = id
      words.splice(words.length - k, k)
      const last = words[words.length - 1]?.toLowerCase()
      if (words.length > 1 && (last === 'no' || last === 'na' || last === 'em')) words.pop()
      break
    }
  }

  const description = words.join(' ').trim()
  if (!description) return null

  return {
    kind,
    amount: kind === 'receita' ? cents : sign * cents,
    description: description.slice(0, 255),
    paymentMethod,
    dependentName,
    categoryHint,
    accountId,
    date,
    installments: kind === 'receita' ? 1 : installments,
  }
}

/** Categoria pelo #texto: nome igual, senão o que começa com o texto, senão o que contém. */
export function findCategoryByHint<T extends { id: string; name: string }>(hint: string, categories: T[]): T | null {
  const h = normalizeText(hint)
  if (!h) return null
  const norm = categories.map((c) => ({ c, n: normalizeText(c.name) }))
  return (
    norm.find((x) => x.n === h)?.c ??
    norm.find((x) => x.n.startsWith(h))?.c ??
    norm.find((x) => x.n.includes(h))?.c ??
    null
  )
}
