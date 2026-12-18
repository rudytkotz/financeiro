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
