import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface ActionMenuItem {
  label: string
  description?: string
  icon: React.ComponentType<{ className?: string }>
  onClick: () => void
  danger?: boolean
}

/** Botão que abre uma lista de ações (ex.: "+ Adicionar" ou "⋯"). */
export default function ActionMenu({ trigger, items, triggerClassName, ariaLabel, align = 'right' }: {
  trigger: ReactNode
  items: ActionMenuItem[]
  triggerClassName?: string
  ariaLabel?: string
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" aria-label={ariaLabel}
        className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div role="menu" className={cn('absolute z-30 mt-1.5 w-64 overflow-hidden rounded-2xl border border-gray-100 bg-white py-1.5 shadow-xl', align === 'right' ? 'right-0' : 'left-0')}>
            {items.map(({ label, description, icon: Icon, onClick, danger }) => (
              <button key={label} type="button" role="menuitem" onClick={() => { setOpen(false); onClick() }}
                className={cn('flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition', danger ? 'text-red-600 hover:bg-red-50' : 'text-gray-800 hover:bg-gray-50')}>
                <span className={cn('mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full', danger ? 'bg-red-50' : 'bg-primary/10 text-primary')}>
                  <Icon className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  {description && <span className="block text-[11px] text-gray-500">{description}</span>}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
