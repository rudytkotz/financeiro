/**
 * Datas "de calendário" no fuso do usuário (Brasil).
 *
 * O servidor roda em UTC: depois das 21h no horário de Brasília, `new Date()`
 * já está no dia seguinte (e, no último dia do mês, no mês seguinte). Use estas
 * funções sempre que a data/mês representar o "hoje" do usuário.
 */
export const APP_TIMEZONE = 'America/Sao_Paulo'

/** Data de hoje (YYYY-MM-DD) no fuso do app. */
export function todayISO(now: Date = new Date()): string {
  // en-CA formata como YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** Mês atual (YYYY-MM) no fuso do app. */
export function currentMonthISO(now: Date = new Date()): string {
  return todayISO(now).slice(0, 7)
}

/** Hora (0-23) e dia da semana (0 = domingo) agora, no fuso do app. */
export function nowParts(now: Date = new Date()): { hour: number; weekday: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIMEZONE,
    hour: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
    day: 'numeric',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return { hour: Number(get('hour')) % 24, weekday: WEEK.indexOf(get('weekday')), day: Number(get('day')) }
}

/** Soma dias a uma data YYYY-MM-DD. */
export function addDaysISO(dateISO: string, days: number): string {
  return new Date(Date.parse(`${dateISO}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Soma meses a um mês YYYY-MM. */
export function shiftMonthISO(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const zero = m - 1 + delta
  const yy = y + Math.floor(zero / 12)
  const mm = ((zero % 12) + 12) % 12 + 1
  return `${yy}-${String(mm).padStart(2, '0')}`
}
