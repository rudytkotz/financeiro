/**
 * Cálculo de financiamentos e empréstimos (Price e SAC), com amortizações
 * extras ("antecipar parcelas") que reduzem o prazo ou o valor da parcela.
 * Todos os valores em centavos; taxa em % ao mês.
 */

export type AmortizationSystem = 'price' | 'sac'
export type PrepaymentMode = 'prazo' | 'parcela'

export interface Prepayment {
  afterInstallment: number // aplicada depois desta parcela (0 = antes da primeira)
  amount: number           // centavos
  mode: PrepaymentMode
}

export interface ScheduleRow {
  number: number        // 1..n
  payment: number       // parcela (juros + amortização)
  interest: number
  amortization: number
  balance: number       // saldo devedor depois desta parcela
}

export interface DebtTerms {
  principal: number     // centavos
  monthlyRate: number   // % ao mês (ex: 1.5)
  installments: number  // total de parcelas
  system: AmortizationSystem
}

/** Taxa ao ano (%) → taxa equivalente ao mês (%). */
export function annualToMonthly(annualPct: number): number {
  return (Math.pow(1 + annualPct / 100, 1 / 12) - 1) * 100
}

/** Parcela fixa da tabela Price. */
export function pricePayment(balance: number, ratePct: number, n: number): number {
  if (n <= 0) return 0
  const i = ratePct / 100
  if (i === 0) return Math.ceil(balance / n)
  return Math.round((balance * i) / (1 - Math.pow(1 + i, -n)))
}

/**
 * Tabela de parcelas, aplicando as amortizações extras na ordem.
 * - mode 'prazo': mantém a parcela (Price) ou a amortização (SAC) e termina antes;
 * - mode 'parcela': mantém o número de parcelas restantes e recalcula o valor.
 */
export function buildSchedule(terms: DebtTerms, prepayments: Prepayment[] = []): ScheduleRow[] {
  const i = terms.monthlyRate / 100
  const rows: ScheduleRow[] = []
  let balance = terms.principal
  let remaining = terms.installments
  let payment = terms.system === 'price' ? pricePayment(balance, terms.monthlyRate, remaining) : 0
  let sacAmort = terms.system === 'sac' ? Math.round(balance / Math.max(remaining, 1)) : 0
  const events = [...prepayments].sort((a, b) => a.afterInstallment - b.afterInstallment)

  const applyEvents = (after: number) => {
    for (const ev of events.filter((e) => e.afterInstallment === after)) {
      balance = Math.max(balance - ev.amount, 0)
      if (balance === 0) return
      if (ev.mode === 'parcela') {
        if (terms.system === 'price') payment = pricePayment(balance, terms.monthlyRate, remaining)
        else sacAmort = Math.round(balance / Math.max(remaining, 1))
      } else if (terms.system === 'price') {
        // Mesma parcela: quantas faltam agora?
        remaining = i === 0
          ? Math.ceil(balance / payment)
          : Math.ceil(-Math.log(1 - (balance * i) / payment) / Math.log(1 + i))
      } else {
        remaining = Math.ceil(balance / Math.max(sacAmort, 1))
      }
    }
  }

  applyEvents(0)
  let number = 0
  while (balance > 0 && remaining > 0 && number < 1200) {
    number++
    const interest = Math.round(balance * i)
    let amortization = terms.system === 'price' ? payment - interest : sacAmort
    // Última parcela (ou arredondamento): quita o saldo
    if (remaining === 1 || amortization >= balance) amortization = balance
    if (amortization < 0) amortization = 0
    balance -= amortization
    rows.push({ number, payment: amortization + interest, interest, amortization, balance })
    remaining--
    applyEvents(number)
  }
  return rows
}

export interface ScheduleSummary {
  totalPaid: number
  totalInterest: number
  installments: number
}

export function summarize(rows: ScheduleRow[]): ScheduleSummary {
  return {
    totalPaid: rows.reduce((s, r) => s + r.payment, 0),
    totalInterest: rows.reduce((s, r) => s + r.interest, 0),
    installments: rows.length,
  }
}
