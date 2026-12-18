import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react'
import { cn } from '@/lib/utils'

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-')
  return `${MONTHS[parseInt(m, 10) - 1] ?? ''} ${y}`
}

interface MonthPickerProps {
  value: string
  onChange: (month: string) => void
  className?: string
}

/**
 * Seletor de mês padrão do app: setas para mês anterior/seguinte, nome do mês
 * em português (clique abre o calendário) e atalho "Hoje" quando fora do mês atual.
 */
export default function MonthPicker({ value, onChange, className }: MonthPickerProps) {
  const today = currentMonth()
  const btn = 'rounded-lg border border-gray-200 bg-white p-2 text-gray-600 transition hover:bg-gray-50 active:scale-95'
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <button type="button" onClick={() => onChange(shiftMonth(value, -1))} className={btn} aria-label="Mês anterior">
        <ChevronLeft className="h-4 w-4" />
      </button>
      <label className="relative inline-flex min-w-[150px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm transition hover:bg-gray-50">
        <CalendarDays className="h-4 w-4 text-gray-400" />
        <span>{monthLabel(value)}</span>
        {/* input nativo invisível por cima: clique abre o calendário do sistema */}
        <input
          type="month"
          value={value}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          onClick={(e) => (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()}
          aria-label="Escolher mês"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <button type="button" onClick={() => onChange(shiftMonth(value, 1))} className={btn} aria-label="Próximo mês">
        <ChevronRight className="h-4 w-4" />
      </button>
      {value !== today && (
        <button type="button" onClick={() => onChange(today)} className="rounded-lg px-2 py-2 text-xs font-medium text-primary hover:underline">
          Hoje
        </button>
      )}
    </div>
  )
}
