import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Users } from 'lucide-react'
import type { Dependent } from '@financeiro/shared'
import { cn } from '@/lib/utils'

/** Valor usado na seleção para "Pessoal" (transações sem dependente). */
export const PERSONAL_ID = '__none__'

interface DependentMultiSelectProps {
  dependents: Dependent[]
  /** IDs selecionados; PERSONAL_ID = Pessoal. Lista vazia = todos. */
  value: string[]
  onChange: (value: string[]) => void
  /** Mostrar a opção "Pessoal (sem dependente)". Padrão: true. */
  includePersonal?: boolean
  className?: string
  /** Classe do botão (para casar com o estilo dos outros filtros da tela). */
  buttonClassName?: string
  ariaLabel?: string
}

/** Resumo do que está selecionado, para o texto do botão. */
export function describeDependentSelection(value: string[], dependents: Dependent[]): string {
  if (value.length === 0) return 'Todos'
  const names = value.map((id) =>
    id === PERSONAL_ID ? 'Pessoal' : dependents.find((d) => d.id === id)?.name ?? '—',
  )
  if (names.length <= 2) return names.join(', ')
  return `${names.length} selecionados`
}

/**
 * Seletor de vários dependentes ao mesmo tempo (lista com caixas de marcar).
 * Nenhum marcado = todos.
 */
export default function DependentMultiSelect({
  dependents,
  value,
  onChange,
  includePersonal = true,
  className,
  buttonClassName,
  ariaLabel = 'Filtrar por dependente',
}: DependentMultiSelectProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const options = [
    ...(includePersonal ? [{ id: PERSONAL_ID, name: 'Pessoal (sem dependente)' }] : []),
    ...dependents.map((d) => ({ id: d.id, name: d.name })),
  ]

  function toggle(id: string) {
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  }

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-2 text-left text-xs transition focus:outline-none focus:ring-1 focus:ring-primary',
          value.length > 0 ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-gray-200 bg-gray-50 text-gray-700',
          buttonClassName,
        )}
      >
        <Users className="h-3.5 w-3.5 flex-shrink-0 opacity-60" />
        <span className="flex-1 truncate">{describeDependentSelection(value, dependents)}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 flex-shrink-0 opacity-60 transition', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute right-0 z-30 mt-1 w-full min-w-[220px] overflow-hidden rounded-xl border border-gray-100 bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-gray-50 px-3 py-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Marque um ou mais</span>
            <div className="flex gap-2 text-[11px] font-medium">
              <button type="button" className="text-primary hover:underline" onClick={() => onChange(options.map((o) => o.id))}>
                Todos
              </button>
              {value.length > 0 && (
                <button type="button" className="text-gray-400 hover:underline" onClick={() => onChange([])}>
                  Limpar
                </button>
              )}
            </div>
          </div>
          <ul className="max-h-64 overflow-y-auto py-1">
            {options.map((o) => {
              const checked = value.includes(o.id)
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={checked}
                    onClick={() => toggle(o.id)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50"
                  >
                    <span
                      className={cn(
                        'flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border',
                        checked ? 'border-violet-500 bg-violet-500 text-white' : 'border-gray-300 bg-white',
                      )}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>
                    <span className="truncate">{o.name}</span>
                  </button>
                </li>
              )
            })}
            {options.length === 0 && <li className="px-3 py-2 text-xs text-gray-400">Nenhum dependente cadastrado</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
