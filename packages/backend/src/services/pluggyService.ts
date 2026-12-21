/**
 * Open Finance pelo acesso pessoal da Pluggy (Pluggy Passport).
 *
 * O dono das credenciais cria um acesso de API no Passport e cadastra no
 * servidor:
 *   PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET  — credenciais do acesso pessoal
 *   PLUGGY_USERNAME                          — usuário do app que pode usar (só ele)
 *
 * No app, ele informa o itemId de cada banco; o servidor lista as contas
 * desse banco, ele escolhe em qual conta do app cada uma entra e os
 * lançamentos chegam sozinhos (a cada 6 horas ou no botão "Sincronizar agora"),
 * marcados para revisão e já passando pelas regras de categoria.
 *
 * Pagamentos de fatura não são importados (nem no banco, nem no cartão): para
 * não contar duas vezes, use "Pagar fatura" no app.
 */
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { accounts, pluggyAccounts, transactions, users, type PluggyAccount } from '../db/schema.js'
import { makeError } from '../lib/errors.js'
import { loadRuleMatcher } from './ruleService.js'
import { addDaysISO, todayISO } from '../lib/dates.js'

const API = (process.env.PLUGGY_API_URL || 'https://api.pluggy.ai').replace(/\/+$/, '')
const FIRST_SYNC_DAYS = 90
const OVERLAP_DAYS = 10

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

let fetchImpl: FetchLike = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) })

/** Chama a Pluggy; falha de rede vira um erro claro (não "erro interno"). */
async function call(url: string, init?: Parameters<FetchLike>[1]): ReturnType<FetchLike> {
  try {
    return await fetchImpl(url, init)
  } catch {
    throw makeError(502, 'PLUGGY_UNREACHABLE', 'Não foi possível falar com a Pluggy agora. Tente de novo em alguns minutos.')
  }
}

/** Só para testes. */
export function __setPluggyFetch(f: FetchLike | null): void {
  fetchImpl = f ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }))
  apiKey = null
}

function credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.PLUGGY_CLIENT_ID
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** A integração está ligada para este usuário? (credenciais + usuário autorizado) */
export async function isPluggyEnabledFor(userId: string): Promise<boolean> {
  const allowed = process.env.PLUGGY_USERNAME?.trim().toLowerCase()
  if (!credentials() || !allowed) return false
  const [u] = await db.select({ username: users.username }).from(users).where(eq(users.id, userId)).limit(1)
  return !!u && u.username.toLowerCase() === allowed
}

async function assertEnabled(userId: string): Promise<void> {
  if (!(await isPluggyEnabledFor(userId))) {
    throw makeError(403, 'PLUGGY_DISABLED', 'A conexão com bancos não está ligada para este usuário.')
  }
}

let apiKey: { key: string; expires: number } | null = null

async function getApiKey(): Promise<string> {
  if (apiKey && apiKey.expires > Date.now()) return apiKey.key
  const creds = credentials()
  if (!creds) throw makeError(503, 'PLUGGY_DISABLED', 'Credenciais da Pluggy não configuradas no servidor.')
  const res = await call(`${API}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(creds),
  })
  if (!res.ok) throw makeError(502, 'PLUGGY_AUTH', `A Pluggy recusou as credenciais (HTTP ${res.status}).`)
  const body = (await res.json()) as { apiKey?: string }
  if (!body.apiKey) throw makeError(502, 'PLUGGY_AUTH', 'A Pluggy não devolveu a chave de acesso.')
  // A chave vale 2 horas; renovamos antes
  apiKey = { key: body.apiKey, expires: Date.now() + 100 * 60 * 1000 }
  return body.apiKey
}

async function pluggyGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = await getApiKey()
  const qs = new URLSearchParams(params).toString()
  const res = await call(`${API}/${path}?${qs}`, { headers: { 'X-API-KEY': key } })
  if (res.status === 401 || res.status === 403) apiKey = null
  if (!res.ok) throw makeError(502, 'PLUGGY_ERROR', `Erro da Pluggy em ${path} (HTTP ${res.status}).`)
  return (await res.json()) as T
}

interface PluggyApiAccount {
  id: string
  name: string
  type: string
  subtype?: string | null
  number?: string | null
  marketingName?: string | null
}

export interface PluggyApiTransaction {
  id: string
  date: string
  description: string
  descriptionRaw?: string | null
  type: 'DEBIT' | 'CREDIT'
  amount: number
  status?: 'PENDING' | 'POSTED'
  operationType?: string | null
  paymentData?: { paymentMethod?: string | null } | null
  merchant?: { name?: string | null; businessName?: string | null } | null
}

// ---------------------------------------------------------------------------
// Conversão de um lançamento da Pluggy para o app (função pura)
// ---------------------------------------------------------------------------

const BILL_PAYMENT = /(pag(amento|to)?\.?\s*(de\s+|da\s+)?fatura|fatura\s+(do\s+)?cart|pagamento\s+recebido|pagamento\s+efetuado|pgto\s+cart)/i

/** Data do lançamento no fuso de Brasília (a Pluggy manda em UTC). */
export function pluggyDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  if (isNaN(d.getTime())) return value.slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export interface MappedTransaction {
  date: string
  description: string
  amount: number           // centavos, com o sinal do app (despesa +, reembolso -, receita +)
  kind: 'despesa' | 'receita'
  paymentMethod: string
}

export function mapPluggyTransaction(tx: PluggyApiTransaction, isCard: boolean): MappedTransaction | null {
  if (tx.status === 'PENDING') return null
  const cents = Math.round(Math.abs(Number(tx.amount)) * 100)
  if (!cents) return null
  const description = (tx.description || tx.descriptionRaw || tx.merchant?.name || 'Lançamento do banco').trim().slice(0, 255)
  if (BILL_PAYMENT.test(description)) return null
  const date = pluggyDate(tx.date)
  if (isCard) {
    // Cartão: débito = compra; crédito = estorno/reembolso
    return tx.type === 'CREDIT'
      ? { date, description, amount: -cents, kind: 'despesa', paymentMethod: 'credito' }
      : { date, description, amount: cents, kind: 'despesa', paymentMethod: 'credito' }
  }
  const op = `${tx.operationType ?? ''} ${tx.paymentData?.paymentMethod ?? ''} ${description}`.toUpperCase()
  const paymentMethod = /\bPIX\b/.test(op) ? 'pix' : /BOLETO/.test(op) ? 'outros' : 'debito'
  return tx.type === 'CREDIT'
    ? { date, description, amount: cents, kind: 'receita', paymentMethod }
    : { date, description, amount: cents, kind: 'despesa', paymentMethod }
}

// ---------------------------------------------------------------------------
// Vínculos
// ---------------------------------------------------------------------------

export interface PluggyAccountView {
  id: string
  itemId: string
  name: string
  type: string
  subtype: string | null
  number: string | null
  accountId: string | null
  lastSyncAt: string | null
  lastError: string | null
}

function view(r: PluggyAccount): PluggyAccountView {
  return {
    id: r.id,
    itemId: r.itemId,
    name: r.name,
    type: r.type,
    subtype: r.subtype,
    number: r.number,
    accountId: r.accountId,
    lastSyncAt: r.lastSyncAt ? r.lastSyncAt.toISOString() : null,
    lastError: r.lastError,
  }
}

export async function getPluggyStatus(userId: string): Promise<{ enabled: boolean; accounts: PluggyAccountView[] }> {
  if (!(await isPluggyEnabledFor(userId))) return { enabled: false, accounts: [] }
  const rows = await db.select().from(pluggyAccounts).where(eq(pluggyAccounts.userId, userId))
  return { enabled: true, accounts: rows.map(view).sort((a, b) => a.name.localeCompare(b.name)) }
}

/** Lê as contas de um banco (itemId) e guarda o vínculo. */
export async function linkPluggyItem(userId: string, itemId: string): Promise<PluggyAccountView[]> {
  await assertEnabled(userId)
  const id = itemId.trim()
  if (!/^[0-9a-f-]{20,64}$/i.test(id)) throw makeError(422, 'VALIDATION_ERROR', 'Cole o itemId que aparece no Passport (um código com letras, números e traços).')
  const page = await pluggyGet<{ results: PluggyApiAccount[] }>('accounts', { itemId: id })
  const list = page.results ?? []
  if (list.length === 0) throw makeError(404, 'PLUGGY_EMPTY', 'Nenhuma conta encontrada nesse banco. Confira se ele está liberado na API do Passport.')
  for (const a of list) {
    await db
      .insert(pluggyAccounts)
      .values({
        userId,
        itemId: id,
        pluggyAccountId: a.id,
        name: (a.marketingName || a.name || 'Conta').slice(0, 120),
        type: a.type,
        subtype: a.subtype ?? null,
        number: a.number ?? null,
      })
      .onConflictDoUpdate({
        target: [pluggyAccounts.userId, pluggyAccounts.pluggyAccountId],
        set: { itemId: id, name: (a.marketingName || a.name || 'Conta').slice(0, 120), type: a.type, subtype: a.subtype ?? null, number: a.number ?? null },
      })
  }
  return (await getPluggyStatus(userId)).accounts.filter((a) => a.itemId === id)
}

/** Escolhe a conta do app que recebe os lançamentos (null = não importar). */
export async function mapPluggyAccount(userId: string, id: string, accountId: string | null): Promise<void> {
  await assertEnabled(userId)
  const [row] = await db.select().from(pluggyAccounts).where(and(eq(pluggyAccounts.id, id), eq(pluggyAccounts.userId, userId))).limit(1)
  if (!row) throw makeError(404, 'NOT_FOUND', 'Conta do banco não encontrada.')
  if (accountId) {
    const [acc] = await db.select({ type: accounts.type }).from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.userId, userId))).limit(1)
    if (!acc) throw makeError(404, 'NOT_FOUND', 'Conta do app não encontrada.')
    const isCard = acc.type === 'cartao'
    if (isCard !== (row.type === 'CREDIT')) {
      throw makeError(422, 'TYPE_MISMATCH', row.type === 'CREDIT' ? 'Cartão do banco precisa ir para um cartão no app.' : 'Conta do banco precisa ir para uma conta (não cartão) no app.')
    }
  }
  await db.update(pluggyAccounts).set({ accountId }).where(eq(pluggyAccounts.id, id))
}

export async function unlinkPluggyItem(userId: string, itemId: string): Promise<void> {
  await db.delete(pluggyAccounts).where(and(eq(pluggyAccounts.userId, userId), eq(pluggyAccounts.itemId, itemId)))
}

// ---------------------------------------------------------------------------
// Sincronização
// ---------------------------------------------------------------------------

async function fetchTransactions(pluggyAccountId: string, dateFrom: string): Promise<PluggyApiTransaction[]> {
  const out: PluggyApiTransaction[] = []
  let after: string | null = null
  for (let page = 0; page < 50; page++) {
    const params: Record<string, string> = { accountId: pluggyAccountId, dateFrom }
    if (after) params.after = after
    const res: { results?: PluggyApiTransaction[]; next?: string | null } = await pluggyGet('v2/transactions', params)
    out.push(...(res.results ?? []))
    if (!res.next) break
    after = new URL(res.next, API).searchParams.get('after')
    if (!after) break
  }
  return out
}

export interface SyncResult {
  created: number
  accounts: number
  errors: string[]
}

export async function syncPluggyForUser(userId: string): Promise<SyncResult> {
  await assertEnabled(userId)
  const rows = await db
    .select({ p: pluggyAccounts, accType: accounts.type })
    .from(pluggyAccounts)
    .innerJoin(accounts, eq(accounts.id, pluggyAccounts.accountId))
    .where(and(eq(pluggyAccounts.userId, userId), isNotNull(pluggyAccounts.accountId)))
  const result: SyncResult = { created: 0, accounts: rows.length, errors: [] }
  if (rows.length === 0) return result
  const matcher = await loadRuleMatcher(userId)
  const today = todayISO()

  for (const { p, accType } of rows) {
    try {
      const dateFrom = p.lastSyncAt
        ? addDaysISO(pluggyDate(p.lastSyncAt.toISOString()), -OVERLAP_DAYS)
        : addDaysISO(today, -FIRST_SYNC_DAYS)
      const list = await fetchTransactions(p.pluggyAccountId, dateFrom)
      const values = []
      for (const tx of list) {
        const m = mapPluggyTransaction(tx, accType === 'cartao')
        if (!m) continue
        const rule = matcher(m.description)
        values.push({
          date: m.date,
          description: m.description,
          amount: m.amount,
          kind: m.kind,
          categoryId: rule?.categoryId ?? null,
          dependentId: rule?.dependentId ?? null,
          accountId: p.accountId,
          source: 'pluggy',
          needsReview: true,
          paymentMethod: m.paymentMethod,
          referenceMonth: m.date.slice(0, 7),
          paid: true,
          paidAt: m.date,
          externalId: `pluggy:${tx.id}`,
          userId,
        })
      }
      for (let i = 0; i < values.length; i += 200) {
        const inserted = await db
          .insert(transactions)
          .values(values.slice(i, i + 200))
          .onConflictDoNothing({ target: [transactions.userId, transactions.externalId], where: sql`external_id IS NOT NULL` })
          .returning({ id: transactions.id })
        result.created += inserted.length
      }
      await db.update(pluggyAccounts).set({ lastSyncAt: new Date(), lastError: null }).where(eq(pluggyAccounts.id, p.id))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      result.errors.push(`${p.name}: ${msg}`)
      await db.update(pluggyAccounts).set({ lastError: msg.slice(0, 500) }).where(eq(pluggyAccounts.id, p.id))
    }
  }
  return result
}

/** Agendador: sincroniza todos os usuários com contas vinculadas. */
export async function syncPluggyForAll(): Promise<number> {
  if (!credentials()) return 0
  const userIds = await db
    .selectDistinct({ userId: pluggyAccounts.userId })
    .from(pluggyAccounts)
    .where(isNotNull(pluggyAccounts.accountId))
  let created = 0
  for (const { userId } of userIds) {
    if (!(await isPluggyEnabledFor(userId))) continue
    created += (await syncPluggyForUser(userId)).created
  }
  return created
}
