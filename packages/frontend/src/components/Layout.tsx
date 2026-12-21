import { useState } from 'react'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import {
  LayoutDashboard,
  ArrowLeftRight,
  Wallet,
  Target,
  LineChart,
  BarChart3,
  Shield,
  LogOut,
  Moon,
  Sun,
  MoreHorizontal,
  X,
  Landmark,
  UserCog,
  Eye,
  EyeOff,
  Plus,
} from 'lucide-react'
import { getActAs, setActAs } from '../lib/api'
import OnboardingWizard from './OnboardingWizard'
import { cn } from '../lib/utils'
import { useAuth } from '../hooks/useAuth'
import { useDarkMode } from '../hooks/useDarkMode'
import { valuesHidden, setValuesHidden } from '../lib/money'

export default function Layout() {
  const { user, logout } = useAuth()
  const { isDark, toggle } = useDarkMode()
  const navigate = useNavigate()
  const location = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  const [hidden, setHidden] = useState(valuesHidden)
  const actAs = getActAs()
  const [showOnboarding, setShowOnboarding] = useState(() => user?.onboardingDone === false && !actAs)

  // Menu agrupado por assunto (como nos apps de banco)
  const navGroups: { title: string; items: NavItem[] }[] = [
    { title: 'Dia a dia', items: [
      { to: '/', label: 'Painel', icon: LayoutDashboard },
      { to: '/transactions', label: 'Transações', icon: ArrowLeftRight },
      { to: '/accounts', label: 'Contas e cartões', icon: Wallet },
    ] },
    { title: 'Planejar', items: [
      { to: '/goals', label: 'Metas', icon: Target },
      { to: '/debts', label: 'Dívidas', icon: Landmark },
      { to: '/reports', label: 'Relatórios', icon: BarChart3 },
    ] },
    { title: 'Investir', items: [
      { to: '/investments', label: 'Investimentos', icon: LineChart },
    ] },
  ]
  const accountItems: NavItem[] = [
    { to: '/settings', label: 'Minha conta', icon: UserCog },
    ...(user?.isAdmin ? [{ to: '/admin', label: 'Admin', icon: Shield }] : []),
  ]
  const allItems = [...navGroups.flatMap((g) => g.items), ...accountItems]

  // Celular: Painel, Transações, [+], Contas, Mais
  const mobileLeft = allItems.filter((i) => i.to === '/' || i.to === '/transactions')
  const mobileRight = allItems.filter((i) => i.to === '/accounts')
  const secondaryMobileItems = allItems.filter((i) => !['/', '/transactions', '/accounts'].includes(i.to))

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  function toggleHidden() {
    setValuesHidden(!hidden)
    setHidden(!hidden)
  }

  // Abre o formulário de nova transação de qualquer tela
  function openNewTransaction() {
    navigate('/transactions', { state: { openNew: Date.now() } })
  }

  const HideIcon = hidden ? EyeOff : Eye

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:fixed md:inset-y-0 md:left-0 md:z-10 md:w-60 md:flex-col border-r border-gray-100 bg-white">
        <div className="flex h-16 items-center gap-2.5 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-md shadow-indigo-500/30">
            <svg className="h-4 w-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
          </div>
          <h2 className="text-base font-bold tracking-tight text-gray-900">Financeiro</h2>
        </div>

        <button onClick={openNewTransaction}
          className="mx-4 mb-2 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/25 transition hover:bg-primary/90 active:scale-[0.98]">
          <Plus className="h-4 w-4" /> Nova transação
        </button>

        <nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
          {navGroups.map((group) => (
            <div key={group.title}>
              <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-gray-400">{group.title}</p>
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => <SideLink key={item.to} {...item} />)}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-gray-100 px-3 py-3 space-y-0.5">
          {accountItems.map((item) => <SideLink key={item.to} {...item} />)}
          <div className="flex items-center justify-between px-2 pt-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold uppercase text-primary">
                {(user?.username ?? '?').slice(0, 2)}
              </span>
              <span className="truncate text-xs font-medium text-gray-600">{user?.username}</span>
            </span>
            <span className="flex items-center">
              <button onClick={toggleHidden} className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700" title={hidden ? 'Mostrar valores' : 'Esconder valores'} aria-label={hidden ? 'Mostrar valores' : 'Esconder valores'}>
                <HideIcon className="h-4 w-4" />
              </button>
              <button onClick={toggle} className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700" title={isDark ? 'Modo claro' : 'Modo escuro'} aria-label={isDark ? 'Modo claro' : 'Modo escuro'}>
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button onClick={handleLogout} className="rounded-lg p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-500" title="Sair" aria-label="Sair">
                <LogOut className="h-4 w-4" />
              </button>
            </span>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="min-w-0 flex-1 pb-24 md:pb-0 md:ml-60">
        {actAs && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-xs text-amber-900 shadow-sm">
            <Eye className="h-4 w-4" />
            <span>Você está vendo as finanças de <b>{actAs.username}</b>{actAs.permission === 'ver' ? ' (só leitura)' : ''}.</span>
            <button onClick={() => setActAs(null)} className="font-semibold underline">Voltar para as minhas</button>
          </div>
        )}
        {/* Celular: barra do topo com olho e tema */}
        <div className="flex items-center justify-between px-4 pt-3 md:hidden">
          <span className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600">
              <svg className="h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
            </span>
            <span className="text-sm font-semibold text-gray-700">Olá, {user?.username}</span>
          </span>
          <button onClick={toggleHidden} className="rounded-full p-2 text-gray-500 hover:bg-gray-100" aria-label={hidden ? 'Mostrar valores' : 'Esconder valores'}>
            <HideIcon className="h-5 w-5" />
          </button>
        </div>
        {/* key: ao esconder/mostrar valores, a tela é redesenhada com a nova formatação */}
        <div key={hidden ? 'h' : 'v'} className="mx-auto max-w-7xl p-4 md:p-8">
          <Outlet />
        </div>
      </main>

      {showOnboarding && <OnboardingWizard onClose={() => setShowOnboarding(false)} />}

      {/* Mobile bottom navigation — Painel, Transações, [+], Contas, Mais */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 items-end border-t border-gray-100 bg-white/95 px-1 pb-1.5 pt-1 backdrop-blur md:hidden safe-bottom">
        {mobileLeft.map((item) => <BottomLink key={item.to} {...item} />)}
        <div className="flex justify-center">
          <button onClick={openNewTransaction} aria-label="Nova transação"
            className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/40 ring-4 ring-white transition active:scale-95">
            <Plus className="h-7 w-7" />
          </button>
        </div>
        {mobileRight.map((item) => <BottomLink key={item.to} {...item} />)}
        <button
          onClick={() => setMoreOpen(true)}
          className={cn('flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium transition-colors',
            secondaryMobileItems.some((i) => location.pathname.startsWith(i.to)) ? 'text-primary' : 'text-gray-400')}
        >
          <MoreHorizontal className="h-5 w-5" />
          <span>Mais</span>
        </button>
      </nav>

      {/* Mobile "Mais" drawer */}
      {moreOpen && (
        <div className="fixed inset-0 z-30 md:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMoreOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-card p-4 pb-6 shadow-2xl animate-in slide-in-from-bottom duration-200 safe-bottom">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-gray-200" />
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold text-foreground">Menu</span>
              <button onClick={() => setMoreOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted" aria-label="Fechar menu">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {secondaryMobileItems.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} onClick={() => setMoreOpen(false)}
                  className={({ isActive }) => cn(
                    'flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-[11px] font-medium transition',
                    isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'
                  )}>
                  <Icon className="h-5 w-5" />
                  <span className="text-center leading-tight">{label}</span>
                </NavLink>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={() => { toggle(); }}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs font-medium text-muted-foreground hover:bg-muted transition">
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                {isDark ? 'Modo claro' : 'Modo escuro'}
              </button>
              <button onClick={() => { setMoreOpen(false); handleLogout() }}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-red-200 px-3 py-2.5 text-xs font-medium text-red-500 hover:bg-red-50 transition">
                <LogOut className="h-4 w-4" />
                Sair
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
}

function SideLink({ to, label, icon: Icon }: NavItem) {
  return (
    <NavLink to={to} end={to === '/'}
      className={({ isActive }) => cn(
        'relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition',
        isActive ? 'bg-primary/10 text-primary' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
      )}>
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-primary" />}
          <Icon className={cn('h-[18px] w-[18px] flex-shrink-0', isActive ? 'text-primary' : 'text-gray-400')} />
          {label}
        </>
      )}
    </NavLink>
  )
}

function BottomLink({ to, label, icon: Icon }: NavItem) {
  return (
    <NavLink to={to} end={to === '/'}
      className={({ isActive }) => cn(
        'flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium transition-colors',
        isActive ? 'text-primary' : 'text-gray-400'
      )}>
      <Icon className="h-5 w-5" />
      <span className="truncate max-w-[64px]">{label === 'Contas e cartões' ? 'Contas' : label}</span>
    </NavLink>
  )
}
