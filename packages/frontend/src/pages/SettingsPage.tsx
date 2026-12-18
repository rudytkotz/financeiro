import { useRef, useState } from 'react'
import { Users, ShieldCheck, Download, Upload, Trash2, Eye, Sparkles, LogOut, Landmark, RefreshCw } from 'lucide-react'
import {
  useShares, useCreateShare, useUpdateShare, useDeleteShare,
  useSecurity, useChangePassword, useLogoutEverywhere, useSetTwoFactor,
  useRestoreBackup, downloadBackup,
  usePluggy, useLinkPluggyItem, useUnlinkPluggyItem, useMapPluggyAccount, useSyncPluggy,
} from '@/hooks/useSettings'
import { useAccounts } from '@/hooks/useAccounts'
import { getActAs, setActAs } from '@/lib/api'
import { toast, errorMessage } from '@/lib/toast'
import OnboardingWizard from '@/components/OnboardingWizard'

const input = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30'
const btnPrimary = 'rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50'
const btnGhost = 'rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50'

function Card({ icon: Icon, title, subtitle, children }: { icon: typeof Users; title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-start gap-3">
        <div className="rounded-lg bg-primary/10 p-2"><Icon className="h-4 w-4 text-primary" /></div>
        <div>
          <h2 className="text-sm font-bold text-gray-900">{title}</h2>
          <p className="mt-0.5 text-xs text-gray-400">{subtitle}</p>
        </div>
      </div>
      {children}
    </section>
  )
}

export default function SettingsPage() {
  const actAs = getActAs()
  const [wizard, setWizard] = useState(false)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Minha conta</h1>
        <p className="text-sm text-gray-500">Compartilhamento, segurança e backup.</p>
      </div>
      {actAs ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Você está vendo as finanças de <b>{actAs.username}</b>. As configurações da conta só aparecem nas suas próprias finanças.
          <button onClick={() => setActAs(null)} className="ml-2 font-semibold underline">Voltar para as minhas</button>
        </div>
      ) : (
        <>
          <BanksCard />
          <SharingCard />
          <SecurityCard />
          <BackupCard />
          <Card icon={Sparkles} title="Primeiros passos" subtitle="O passo a passo para cadastrar contas, cartões, renda e Telegram.">
            <button onClick={() => setWizard(true)} className={btnGhost}>Abrir primeiros passos</button>
          </Card>
          {wizard && <OnboardingWizard onClose={() => setWizard(false)} />}
        </>
      )}
    </div>
  )
}

function SharingCard() {
  const { data } = useShares()
  const create = useCreateShare()
  const update = useUpdateShare()
  const remove = useDeleteShare()
  const [username, setUsername] = useState('')
  const [permission, setPermission] = useState<'ver' | 'editar'>('ver')

  return (
    <Card icon={Users} title="Compartilhar finanças" subtitle="Dê acesso a outra pessoa (por exemplo, cônjuge) pelo nome de usuário dela no Financeiro. Cada um continua com o próprio login.">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault()
        if (!username.trim()) return
        create.mutate({ username: username.trim(), permission }, { onSuccess: () => setUsername('') })
      }}>
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Usuário da pessoa" className={`${input} flex-1 min-w-[160px]`} />
        <select value={permission} onChange={(e) => setPermission(e.target.value as 'ver' | 'editar')} className={input}>
          <option value="ver">Só ver</option>
          <option value="editar">Ver e editar</option>
        </select>
        <button type="submit" disabled={create.isPending} className={btnPrimary}>Dar acesso</button>
      </form>

      {(data?.given.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">Quem vê as suas finanças</p>
          <ul className="divide-y rounded-lg border">
            {data!.given.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="flex-1 font-medium text-gray-800">{s.memberUsername}</span>
                <select value={s.permission} onChange={(e) => update.mutate({ id: s.id, permission: e.target.value as 'ver' | 'editar' })} className="cell-select text-xs">
                  <option value="ver">Só ver</option>
                  <option value="editar">Ver e editar</option>
                </select>
                <button onClick={() => { if (confirm(`Tirar o acesso de ${s.memberUsername}?`)) remove.mutate(s.id) }} className="rounded p-1 text-gray-400 hover:text-red-500" title="Remover acesso">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(data?.received.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">Finanças compartilhadas com você</p>
          <ul className="divide-y rounded-lg border">
            {data!.received.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="flex-1 font-medium text-gray-800">{s.ownerUsername}</span>
                <span className="text-xs text-gray-400">{s.permission === 'ver' ? 'só ver' : 'ver e editar'}</span>
                <button onClick={() => setActAs({ id: s.ownerId, username: s.ownerUsername, permission: s.permission })} className={`${btnGhost} inline-flex items-center gap-1 py-1 text-xs`}>
                  <Eye className="h-3.5 w-3.5" /> Abrir
                </button>
                <button onClick={() => { if (confirm(`Sair das finanças de ${s.ownerUsername}?`)) remove.mutate(s.id) }} className="rounded p-1 text-gray-400 hover:text-red-500" title="Sair">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

const METHOD_LABEL: Record<string, string> = { senha: 'Senha', 'senha+telegram': 'Senha + código', cadastro: 'Cadastro' }

function SecurityCard() {
  const { data } = useSecurity()
  const change = useChangePassword()
  const logoutAll = useLogoutEverywhere()
  const twoFactor = useSetTwoFactor()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  return (
    <Card icon={ShieldCheck} title="Segurança" subtitle="Senha, verificação em duas etapas pelo Telegram e acessos recentes.">
      <form className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
        e.preventDefault()
        change.mutate({ currentPassword: current, newPassword: next }, { onSuccess: () => { setCurrent(''); setNext('') } })
      }}>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Senha atual" autoComplete="current-password" required className={input} />
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="Nova senha (mín. 8)" autoComplete="new-password" required minLength={8} className={input} />
        <button type="submit" disabled={change.isPending} className={btnPrimary}>Trocar senha</button>
      </form>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 p-3">
        <div className="text-sm">
          <p className="font-medium text-gray-800">Verificação em duas etapas</p>
          <p className="text-xs text-gray-500">
            {data?.telegramLinked
              ? 'Ao entrar, além da senha, você recebe um código no Telegram.'
              : 'Vincule o Telegram primeiro: mande /vincular usuario senha para o bot.'}
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={!!data?.twoFactor} disabled={!data?.telegramLinked || twoFactor.isPending}
            onChange={(e) => twoFactor.mutate(e.target.checked)} className="h-4 w-4 accent-primary" />
          {data?.twoFactor ? 'Ligada' : 'Desligada'}
        </label>
      </div>

      <div className="mt-4">
        <div className="mb-1 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">Acessos recentes</p>
          <button onClick={() => { if (confirm('Encerrar todas as outras sessões? Quem estiver logado em outro aparelho vai precisar entrar de novo.')) logoutAll.mutate() }}
            className="inline-flex items-center gap-1 text-xs font-medium text-red-500 hover:underline">
            <LogOut className="h-3.5 w-3.5" /> Sair de todos os aparelhos
          </button>
        </div>
        {(data?.logins.length ?? 0) === 0 ? (
          <p className="text-xs text-gray-400">Nenhum acesso registrado ainda.</p>
        ) : (
          <ul className="max-h-56 divide-y overflow-auto rounded-lg border text-xs">
            {data!.logins.map((l, i) => (
              <li key={i} className="flex items-center gap-2 px-3 py-1.5">
                <span className={`h-2 w-2 flex-shrink-0 rounded-full ${l.success ? 'bg-emerald-500' : 'bg-red-500'}`} />
                <span className="w-32 flex-shrink-0 text-gray-600">{l.createdAt ? new Date(l.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}</span>
                <span className="w-24 flex-shrink-0 text-gray-500">{l.success ? (METHOD_LABEL[l.method] ?? l.method) : 'Falhou'}</span>
                <span className="min-w-0 flex-1 truncate text-gray-400" title={l.userAgent ?? ''}>{l.ip ?? ''} · {shortAgent(l.userAgent)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

function shortAgent(ua: string | null): string {
  if (!ua) return 'desconhecido'
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''
  return [br, os].filter(Boolean).join(' · ') || ua.slice(0, 40)
}

function BackupCard() {
  const restore = useRestoreBackup()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function handleFile(file: File) {
    try {
      const backup = JSON.parse(await file.text())
      if (!backup || typeof backup !== 'object' || !backup.data) throw new Error('Arquivo não parece um backup do Financeiro.')
      const typed = prompt('Restaurar apaga TODOS os seus dados atuais e coloca os do arquivo no lugar. Digite RESTAURAR para continuar.')
      if (typed !== 'RESTAURAR') return
      restore.mutate(backup)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível ler o arquivo.')
    }
  }

  return (
    <Card icon={Download} title="Backup" subtitle="Baixe uma cópia completa dos seus dados (contas, lançamentos, investimentos, metas...) em um arquivo JSON.">
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={`${btnPrimary} inline-flex items-center gap-1.5`} onClick={async () => {
          setBusy(true)
          try { await downloadBackup() } catch { toast.error('Não foi possível gerar o backup.') } finally { setBusy(false) }
        }}>
          <Download className="h-4 w-4" /> {busy ? 'Gerando...' : 'Baixar backup'}
        </button>
        <button disabled={restore.isPending} onClick={() => fileRef.current?.click()} className={`${btnGhost} inline-flex items-center gap-1.5`}>
          <Upload className="h-4 w-4" /> {restore.isPending ? 'Restaurando...' : 'Restaurar de um arquivo'}
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleFile(f) }} />
      </div>
      <p className="mt-2 text-xs text-gray-400">Restaurar só aceita backups da sua própria conta e substitui tudo o que existe hoje.</p>
    </Card>
  )
}

function BanksCard() {
  const { data } = usePluggy()
  const { data: appAccounts } = useAccounts()
  const link = useLinkPluggyItem()
  const unlink = useUnlinkPluggyItem()
  const map = useMapPluggyAccount()
  const sync = useSyncPluggy()
  const [itemId, setItemId] = useState('')

  if (!data?.enabled) return null
  const items = [...new Set(data.accounts.map((a) => a.itemId))]
  const active = (appAccounts ?? []).filter((a) => !a.archived)

  return (
    <Card icon={Landmark} title="Bancos conectados (Open Finance)" subtitle="Lançamentos dos seus bancos chegam sozinhos a cada 6 horas pela Pluggy, entram na caixa Para revisar e passam pelas suas regras de categoria.">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault()
        if (itemId.trim()) link.mutate(itemId.trim(), { onSuccess: () => setItemId('') })
      }}>
        <input value={itemId} onChange={(e) => setItemId(e.target.value)} placeholder="itemId do banco (Passport › Acesso à API)" className={`${input} flex-1 min-w-[220px] font-mono text-xs`} />
        <button type="submit" disabled={link.isPending || !itemId.trim()} className={btnPrimary}>{link.isPending ? 'Lendo contas...' : 'Vincular banco'}</button>
      </form>

      {items.map((item) => (
        <div key={item} className="mt-4">
          <div className="mb-1 flex items-center justify-between">
            <p className="font-mono text-[10px] text-gray-400">{item}</p>
            <button onClick={() => { if (confirm('Desvincular este banco? Os lançamentos já importados continuam.')) unlink.mutate(item) }} className="text-xs text-red-500 hover:underline">Desvincular</button>
          </div>
          <ul className="divide-y rounded-lg border">
            {data.accounts.filter((a) => a.itemId === item).map((a) => {
              const isCard = a.type === 'CREDIT'
              const options = active.filter((acc) => (acc.type === 'cartao') === isCard)
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <div className="min-w-[160px] flex-1">
                    <p className="font-medium text-gray-800">{a.name}{a.number ? ` · ${a.number}` : ''}</p>
                    <p className="text-[11px] text-gray-400">
                      {isCard ? 'Cartão de crédito' : 'Conta'}
                      {a.lastSyncAt && ` · sincronizado ${new Date(a.lastSyncAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`}
                    </p>
                    {a.lastError && <p className="text-[11px] text-red-500">{a.lastError}</p>}
                  </div>
                  <select value={a.accountId ?? ''} onChange={(e) => map.mutate({ id: a.id, accountId: e.target.value || null })} className={`${input} py-1.5 text-xs`}>
                    <option value="">Não importar</option>
                    {options.map((acc) => <option key={acc.id} value={acc.id}>Entrar em: {acc.name}</option>)}
                  </select>
                </li>
              )
            })}
          </ul>
        </div>
      ))}

      {data.accounts.some((a) => a.accountId) && (
        <button disabled={sync.isPending} className={`${btnGhost} mt-4 inline-flex items-center gap-1.5`} onClick={() => sync.mutate(undefined, {
          onSuccess: (r) => {
            if (r.errors.length) toast.error(`Alguns bancos falharam: ${r.errors.join('; ')}`)
            else toast.success(r.created ? `${r.created} lançamento(s) novo(s), na caixa Para revisar` : 'Tudo em dia, nada novo')
          },
          onError: (err) => toast.error(errorMessage(err)),
        })}>
          <RefreshCw className={`h-4 w-4 ${sync.isPending ? 'animate-spin' : ''}`} /> {sync.isPending ? 'Sincronizando...' : 'Sincronizar agora'}
        </button>
      )}
      <p className="mt-2 text-xs text-gray-400">Na primeira vez entram os últimos 90 dias. Pagamentos de fatura não são importados: use "Pagar fatura" no cartão para não contar duas vezes.</p>
    </Card>
  )
}
