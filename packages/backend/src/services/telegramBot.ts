import { listPriceAlerts, createPriceAlert } from './priceAlertService.js'
import * as TelegramBotModule from 'node-telegram-bot-api'
// Handle both default and named exports (CJS/ESM interop)
const TelegramBot = (TelegramBotModule as any).default ?? TelegramBotModule
import { eq, and, sql, isNull, desc } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { db } from '../db/index.js'
import { todayISO, currentMonthISO } from '../lib/dates.js'
import { users, telegramLinks, transactions, dependents, accounts, categories, investments } from '../db/schema.js'
import { parseMessage, findCategoryByHint } from '../lib/telegramParser.js'
import { normalizeText } from '../lib/text.js'
import { loadRuleMatcher } from './ruleService.js'
import { createTransaction, listBills } from './transactionService.js'
import { listAccounts } from './accountService.js'
import { getCardUsage, listInvoices } from './invoiceService.js'
import { getAlerts, formatAlertsMessage } from './alertService.js'
import { buildDailyDigest } from './notificationService.js'
import { escapeMarkdown } from '../lib/markdown.js'

// Referência ao bot em nível de módulo para permitir envio proativo de alertas
let botInstance: any = null


/**
 * Envia mensagem sem nunca deixar a promise rejeitada sem tratamento: um erro
 * do Telegram (ex: Markdown inválido) derrubaria o processo do servidor.
 * Se o Markdown for recusado, reenvia como texto puro.
 */
async function safeSend(bot: any, chatId: number | string, text: string, options?: Record<string, unknown>): Promise<void> {
  try {
    await bot.sendMessage(chatId, text, options)
  } catch (err) {
    if (options?.parse_mode) {
      try {
        await bot.sendMessage(chatId, text)
        return
      } catch { /* cai no log abaixo */ }
    }
    console.error('Telegram sendMessage falhou:', err)
  }
}

// Limite de tentativas de /vincular por chat (anti força bruta)
const LINK_MAX_FAILURES = 5
const LINK_WINDOW_MS = 15 * 60 * 1000
const linkFailures = new Map<string, { count: number; since: number }>()

function isLinkBlocked(chatId: string): boolean {
  const entry = linkFailures.get(chatId)
  if (!entry) return false
  if (Date.now() - entry.since > LINK_WINDOW_MS) {
    linkFailures.delete(chatId)
    return false
  }
  return entry.count >= LINK_MAX_FAILURES
}

function registerLinkFailure(chatId: string): void {
  const entry = linkFailures.get(chatId)
  if (!entry || Date.now() - entry.since > LINK_WINDOW_MS) {
    linkFailures.set(chatId, { count: 1, since: Date.now() })
  } else {
    entry.count++
  }
}

// Data/mês no fuso de Brasília (o servidor roda em UTC)
const getCurrentMonth = currentMonthISO
const getCurrentDate = todayISO

function brl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function ddmm(dateISO: string): string {
  return `${dateISO.slice(8, 10)}/${dateISO.slice(5, 7)}`
}

async function linkedUserId(chatId: number | string): Promise<string | null> {
  const [link] = await db
    .select({ userId: telegramLinks.userId })
    .from(telegramLinks)
    .where(eq(telegramLinks.chatId, String(chatId)))
    .limit(1)
  return link?.userId ?? null
}

// Escolha de dependente pendente (botões): chave curta → lançamento(s)
interface PendingDependent {
  userId: string
  transactionId: string
  purchaseId: string | null
  name: string
  options: { id: string; name: string }[]
  expires: number
}
const pendingDependents = new Map<string, PendingDependent>()

function rememberPending(p: Omit<PendingDependent, 'expires'>): string {
  const now = Date.now()
  for (const [k, v] of pendingDependents) if (v.expires < now) pendingDependents.delete(k)
  const key = Math.random().toString(36).slice(2, 10)
  pendingDependents.set(key, { ...p, expires: now + 60 * 60 * 1000 })
  return key
}

async function setDependentOnPurchase(p: PendingDependent, dependentId: string): Promise<void> {
  const where = p.purchaseId
    ? and(eq(transactions.purchaseId, p.purchaseId), eq(transactions.userId, p.userId))
    : and(eq(transactions.id, p.transactionId), eq(transactions.userId, p.userId))
  await db.update(transactions).set({ dependentId, updatedAt: new Date() }).where(where)
}

const HELP_TEXT =
  `🏦 *Financeiro Bot*\n\n` +
  `*Lançar:* envie \`valor descrição\`\n` +
  `• \`150,50 ifood\` — despesa no crédito\n` +
  `• \`pix 800 aluguel\` — pix (também \`deb\`, \`din\`, \`cred\`)\n` +
  `• \`+3500 salário\` — receita\n` +
  `• \`-50 estorno uber\` — reembolso\n` +
  `• \`45 almoço #alimentação\` — com categoria\n` +
  `• \`45 almoço nubank\` — na conta/cartão (nome no fim)\n` +
  `• \`80 mercado ontem\` ou \`15/12\` — outra data\n` +
  `• \`1200 tv 10x\` — parcelado\n` +
  `• \`150 ifood @maria\` — com dependente\n\n` +
  `*Consultar:*\n` +
  `• /saldo — saldo das contas\n` +
  `• /fatura — faturas dos cartões\n` +
  `• /mes — resumo do mês\n` +
  `• /contas — contas a pagar\n` +
  `• /alertas — alertas financeiros\n` +
  `• /notificacoes — alertas automáticos e resumos\n` +
  `• /preco PETR4 > 40 — avisa quando o ativo passar do preço (use < para queda)\n` +
  `• /desfazer — apaga o último lançamento feito aqui\n\n` +
  `*Conta:* /vincular usuario senha · /desvincular · /status · /novasenha novaSenha`

export function startTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    console.log('⚠️  TELEGRAM_BOT_TOKEN not set — bot disabled')
    return
  }

  const bot = new TelegramBot(token, { polling: true })
  botInstance = bot
  console.log('🤖 Telegram bot started')

  // /start command
  bot.onText(/^\/(start|ajuda|help)\b/, (msg: any) => {
    void safeSend(bot, msg.chat.id, HELP_TEXT, { parse_mode: 'Markdown' })
  })

  // /vincular command
  bot.onText(/\/vincular\s+(\S+)\s+(\S+)/, async (msg: any, match: RegExpExecArray | null) => {
    if (!match) return
    const chatId = String(msg.chat.id)
    const username = match[1]
    const password = match[2]

    // A mensagem contém a senha: tenta apagá-la do chat
    try { await bot.deleteMessage(msg.chat.id, msg.message_id) } catch { /* sem permissão: ignora */ }

    if (isLinkBlocked(chatId)) {
      void safeSend(bot, msg.chat.id, '⏳ Muitas tentativas. Aguarde alguns minutos e tente novamente.')
      return
    }

    // Authenticate
    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = lower(${username})`)
      .limit(1)

    const valid = user ? await bcrypt.compare(password, user.passwordHash) : false
    if (!user || !valid) {
      registerLinkFailure(chatId)
      void safeSend(bot, msg.chat.id, '❌ Usuário ou senha inválidos.')
      return
    }
    linkFailures.delete(chatId)

    // Upsert link
    const [existing] = await db
      .select()
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .limit(1)

    if (existing) {
      await db.update(telegramLinks).set({ userId: user.id }).where(eq(telegramLinks.chatId, chatId))
    } else {
      await db.insert(telegramLinks).values({ chatId, userId: user.id })
    }

    void safeSend(bot, msg.chat.id, `✅ Vinculado como *${escapeMarkdown(user.username)}*! Agora pode lançar transações.`, { parse_mode: 'Markdown' })
  })

  // /novasenha <nova> — redefine a senha (prova de posse = chat já vinculado)
  bot.onText(/\/novasenha\s+(\S+)/, async (msg: any, match: RegExpExecArray | null) => {
    if (!match) return
    const chatId = String(msg.chat.id)
    const newPassword = match[1]

    const [link] = await db
      .select({ userId: telegramLinks.userId })
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .limit(1)

    if (!link) {
      void safeSend(bot, msg.chat.id, '❌ Vincule sua conta primeiro com /vincular usuario senha para poder redefinir a senha.')
      return
    }

    if (newPassword.length < 8 || newPassword.length > 100) {
      void safeSend(bot, msg.chat.id, '❌ A senha deve ter entre 8 e 100 caracteres.')
      return
    }

    try {
      const passwordHash = await bcrypt.hash(newPassword, 10)
      // Troca a senha e desconecta os aparelhos com a senha antiga
      await db.update(users).set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, link.userId))
      void safeSend(bot, msg.chat.id, '✅ Senha redefinida com sucesso! Use a nova senha para entrar no app.')
      // Apaga a mensagem com a senha, por segurança (se o bot tiver permissão)
      try { await bot.deleteMessage(msg.chat.id, msg.message_id) } catch { /* sem permissão: ignora */ }
    } catch (err) {
      console.error('Telegram /novasenha error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao redefinir a senha. Tente novamente.')
    }
  })

  // /desvincular command
  bot.onText(/\/desvincular/, async (msg: any) => {
    const chatId = String(msg.chat.id)
    await db.delete(telegramLinks).where(eq(telegramLinks.chatId, chatId))
    void safeSend(bot, msg.chat.id, '✅ Vínculo removido.')
  })

  // /status command
  bot.onText(/\/status/, async (msg: any) => {
    const chatId = String(msg.chat.id)
    const [link] = await db
      .select({ userId: telegramLinks.userId })
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .limit(1)

    if (!link) {
      void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
      return
    }

    const [user] = await db.select({ username: users.username }).from(users).where(eq(users.id, link.userId)).limit(1)
    void safeSend(bot, msg.chat.id, `✅ Vinculado como: *${escapeMarkdown(user?.username ?? 'desconhecido')}*`, { parse_mode: 'Markdown' })
  })

  // /alertas command — alertas financeiros sob demanda
  bot.onText(/\/alertas/, async (msg: any) => {
    const chatId = String(msg.chat.id)
    const [link] = await db
      .select({ userId: telegramLinks.userId })
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .limit(1)

    if (!link) {
      void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
      return
    }

    try {
      const alerts = await getAlerts(link.userId)
      void safeSend(bot, msg.chat.id, formatAlertsMessage(alerts), { parse_mode: 'Markdown' })
    } catch (err) {
      console.error('Telegram /alertas error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao buscar alertas. Tente novamente.')
    }
  })

  // /notificacoes — liga/desliga alertas diários, resumo semanal e mensal
  bot.onText(/^\/notifica[cç](?:o|õ)es\b(.*)/i, async (msg: any, match: RegExpExecArray | null) => {
    const chatId = String(msg.chat.id)
    const [link] = await db.select().from(telegramLinks).where(eq(telegramLinks.chatId, chatId)).limit(1)
    if (!link) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    const args = normalizeText(match?.[1] ?? '').split(' ').filter(Boolean)
    const FIELDS: Record<string, 'notifyDaily' | 'notifyWeekly' | 'notifyMonthly'> = {
      diario: 'notifyDaily', diarios: 'notifyDaily', alertas: 'notifyDaily',
      semanal: 'notifyWeekly', semana: 'notifyWeekly',
      mensal: 'notifyMonthly', mes: 'notifyMonthly',
    }
    if (args.length >= 2 && FIELDS[args[0]] && ['on', 'off', 'liga', 'desliga', 'sim', 'nao'].includes(args[1])) {
      const value = ['on', 'liga', 'sim'].includes(args[1])
      await db.update(telegramLinks).set({ [FIELDS[args[0]]]: value }).where(eq(telegramLinks.chatId, chatId))
      ;(link as any)[FIELDS[args[0]]] = value
    }
    const st = (v: boolean) => (v ? '✅ ligado' : '⛔ desligado')
    void safeSend(bot, msg.chat.id, [
      '🔔 *Notificações automáticas*',
      `• Alertas diários (8h): ${st(link.notifyDaily)}`,
      `• Resumo semanal (domingo, 8h): ${st(link.notifyWeekly)}`,
      `• Fechamento do mês (dia 1, 8h): ${st(link.notifyMonthly)}`,
      '',
      'Para mudar: `/notificacoes diario off`, `/notificacoes semanal on`, `/notificacoes mensal off`',
    ].join('\n'), { parse_mode: 'Markdown' })
  })

  // /saldo — saldo atual e previsto das contas
  bot.onText(/^\/saldo\b/, async (msg: any) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    try {
      const list = (await listAccounts(userId)).filter((a) => !a.archived)
      if (list.length === 0) return void safeSend(bot, msg.chat.id, 'Você ainda não cadastrou contas no app.')
      const lines: string[] = ['💰 *Saldos*']
      let total = 0
      for (const a of list.filter((x) => x.type !== 'cartao')) {
        total += a.currentBalance
        const proj = a.projectedBalance !== a.currentBalance ? ` (fim do mês: ${brl(a.projectedBalance)})` : ''
        lines.push(`• ${escapeMarkdown(a.name)}: ${brl(a.currentBalance)}${proj}`)
      }
      lines.push(`*Total:* ${brl(total)}`)
      const cards = list.filter((x) => x.type === 'cartao')
      if (cards.length > 0) {
        lines.push('', '💳 *Cartões* (limite usado)')
        for (const c of cards) {
          const usage = await getCardUsage(c.id, userId)
          const lim = c.creditLimit ? ` de ${brl(c.creditLimit)}` : ''
          lines.push(`• ${escapeMarkdown(c.name)}: ${brl(usage)}${lim}`)
        }
      }
      void safeSend(bot, msg.chat.id, lines.join('\n'), { parse_mode: 'Markdown' })
    } catch (err) {
      console.error('Telegram /saldo error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao buscar saldos.')
    }
  })

  // /fatura — fatura aberta e a última fechada de cada cartão
  bot.onText(/^\/fatura\b/, async (msg: any) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    try {
      const cards = (await listAccounts(userId)).filter((a) => a.type === 'cartao' && !a.archived)
      if (cards.length === 0) return void safeSend(bot, msg.chat.id, 'Nenhum cartão cadastrado no app.')
      const STATUS: Record<string, string> = { aberta: 'aberta', fechada: 'fechada', parcial: 'paga em parte', paga: 'paga ✅', vencida: 'VENCIDA ⚠️', vazia: 'sem gastos' }
      const lines: string[] = ['💳 *Faturas*']
      for (const c of cards) {
        const ov = await listInvoices(c.id, userId, 1)
        lines.push('', `*${escapeMarkdown(c.name)}*`)
        for (const inv of ov.invoices) {
          const falta = inv.status !== 'paga' && inv.paidAmount > 0 ? ` · falta ${brl(inv.remaining)}` : ''
          lines.push(`• ${inv.referenceMonth.slice(5)}/${inv.referenceMonth.slice(0, 4)}: ${brl(inv.total)} — ${STATUS[inv.status]} (vence ${ddmm(inv.dueDate)})${falta}`)
        }
        if (ov.available != null) lines.push(`Limite disponível: ${brl(ov.available)}`)
      }
      void safeSend(bot, msg.chat.id, lines.join('\n'), { parse_mode: 'Markdown' })
    } catch (err) {
      console.error('Telegram /fatura error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao buscar faturas.')
    }
  })

  // /mes — resumo do mês atual
  bot.onText(/^\/mes\b/, async (msg: any) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    try {
      const month = getCurrentMonth()
      const rows = await db
        .select({
          kind: transactions.kind,
          categoryName: categories.name,
          total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)`,
        })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(and(
          eq(transactions.userId, userId),
          eq(transactions.referenceMonth, month),
          isNull(transactions.deletedAt),
        ))
        .groupBy(transactions.kind, categories.name)
      const despesas = rows.filter((r) => r.kind === 'despesa')
      const gasto = despesas.reduce((s, r) => s + Number(r.total), 0)
      const recebido = rows.filter((r) => r.kind === 'receita').reduce((s, r) => s + Number(r.total), 0)
      const top = despesas
        .map((r) => ({ name: r.categoryName ?? 'Sem categoria', total: Number(r.total) }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 5)
      const lines = [
        `📊 *Resumo de ${month.slice(5)}/${month.slice(0, 4)}*`,
        `Receitas: ${brl(recebido)}`,
        `Despesas: ${brl(gasto)}`,
        `Saldo do mês: ${brl(recebido - gasto)}`,
      ]
      if (top.length > 0) {
        lines.push('', '*Maiores categorias*')
        for (const t of top) lines.push(`• ${escapeMarkdown(t.name)}: ${brl(t.total)}`)
      }
      void safeSend(bot, msg.chat.id, lines.join('\n'), { parse_mode: 'Markdown' })
    } catch (err) {
      console.error('Telegram /mes error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao montar o resumo.')
    }
  })

  // /contas — contas a pagar (vencidas e próximos 7 dias)
  bot.onText(/^\/contas\b/, async (msg: any) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    try {
      const bills = await listBills(userId, 7)
      const pay = [...bills.overdue, ...bills.upcoming].filter((t) => t.kind === 'despesa')
      if (pay.length === 0 && bills.invoices.length === 0) {
        return void safeSend(bot, msg.chat.id, '✅ Nenhuma conta a pagar nos próximos 7 dias.')
      }
      const lines = ['🧾 *Contas a pagar*']
      for (const inv of bills.invoices) {
        const late = inv.dueDate < bills.today ? ' ⚠️ vencida' : ''
        lines.push(`• ${ddmm(inv.dueDate)} — Fatura ${escapeMarkdown(inv.accountName)}: ${brl(inv.remaining)}${late}`)
      }
      for (const t of pay) {
        const late = t.date < bills.today ? ' ⚠️ vencida' : ''
        lines.push(`• ${ddmm(t.date)} — ${escapeMarkdown(t.description)}: ${brl(t.amount)}${late}`)
      }
      lines.push('', 'Marque como pago no app, em Transações › A pagar.')
      void safeSend(bot, msg.chat.id, lines.join('\n'), { parse_mode: 'Markdown' })
    } catch (err) {
      console.error('Telegram /contas error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao buscar as contas.')
    }
  })

  // /desfazer — apaga (lixeira) o último lançamento feito pelo Telegram
  bot.onText(/^\/desfazer\b/, async (msg: any) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    try {
      const [last] = await db
        .select()
        .from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.source, 'telegram'), isNull(transactions.deletedAt)))
        .orderBy(desc(transactions.createdAt))
        .limit(1)
      if (!last) return void safeSend(bot, msg.chat.id, 'Nada para desfazer.')
      const where = last.purchaseId
        ? and(eq(transactions.purchaseId, last.purchaseId), eq(transactions.userId, userId))
        : and(eq(transactions.id, last.id), eq(transactions.userId, userId))
      await db.update(transactions).set({ deletedAt: new Date(), updatedAt: new Date() }).where(where)
      void safeSend(bot, msg.chat.id, `🗑️ Desfeito: ${last.description} (${brl(Math.abs(last.amount))}). Está na lixeira do app.`)
    } catch (err) {
      console.error('Telegram /desfazer error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao desfazer.')
    }
  })

  // /preco TICKER > valor | < valor — cria alerta de preço; sem argumentos, lista
  bot.onText(/^\/preco\b(.*)$/i, async (msg: any, match: RegExpExecArray | null) => {
    const userId = await linkedUserId(msg.chat.id)
    if (!userId) return void safeSend(bot, msg.chat.id, '❌ Nenhuma conta vinculada. Use /vincular usuario senha')
    const args = (match?.[1] ?? '').trim()
    try {
      if (!args) {
        const list = (await listPriceAlerts(userId)).filter((a) => a.active)
        if (list.length === 0) return void safeSend(bot, msg.chat.id, 'Nenhum alerta de preço ativo. Exemplo: /preco PETR4 > 40')
        const lines = list.map((a) => `• ${a.ticker} ${a.direction === 'acima' ? '≥' : '≤'} ${brl(a.targetPrice)}${a.currentPrice ? ` (agora ${brl(a.currentPrice)})` : ''}`)
        return void safeSend(bot, msg.chat.id, `*Alertas de preço*\n${lines.join('\n')}`)
      }
      const m = /^([A-Za-z0-9.-]+)\s*([<>])\s*R?\$?\s*([\d.,]+)$/.exec(args)
      if (!m) return void safeSend(bot, msg.chat.id, 'Use assim: /preco PETR4 > 40 (ou < 30 para queda)')
      const ticker = m[1].toUpperCase()
      const target = Math.round(Number(m[3].replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100)
      if (!target || target <= 0) return void safeSend(bot, msg.chat.id, 'Preço inválido.')
      const [inv] = await db
        .select({ id: investments.id })
        .from(investments)
        .where(and(eq(investments.userId, userId), eq(investments.type, 'renda_variavel'), sql`upper(${investments.ticker}) = ${ticker}`))
        .limit(1)
      if (!inv) return void safeSend(bot, msg.chat.id, `Não achei ${ticker} nos seus investimentos. Cadastre o ativo no app primeiro.`)
      const direction = m[2] === '>' ? 'acima' : 'abaixo'
      await createPriceAlert(userId, { investmentId: inv.id, direction, targetPrice: target })
      void safeSend(bot, msg.chat.id, `🔔 Combinado: aviso quando ${ticker} ficar ${direction} de ${brl(target)}.`)
    } catch (err) {
      console.error('Telegram /preco error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao criar o alerta.')
    }
  })

  // Botões: escolher/criar dependente de um lançamento
  bot.on('callback_query', async (query: any) => {
    const data: string = query.data ?? ''
    const chatId = query.message?.chat?.id
    const answer = (text?: string) => bot.answerCallbackQuery(query.id, text ? { text } : undefined).catch(() => {})
    const m = /^dep:([a-z0-9]+):(new|none|\d+)$/.exec(data)
    if (!m || chatId == null) return void answer()
    const pending = pendingDependents.get(m[1])
    const userId = await linkedUserId(chatId)
    if (!pending || pending.userId !== userId) return void answer('Essa opção expirou.')
    pendingDependents.delete(m[1])
    try {
      let label = ''
      if (m[2] === 'new') {
        const [created] = await db.insert(dependents).values({ name: pending.name, userId: pending.userId }).returning()
        await setDependentOnPurchase(pending, created.id)
        label = `Dependente "${pending.name}" criado e associado.`
      } else if (m[2] !== 'none') {
        const opt = pending.options[Number(m[2])]
        if (opt) {
          await setDependentOnPurchase(pending, opt.id)
          label = `Associado a ${opt.name}.`
        }
      } else {
        label = 'Mantido sem dependente.'
      }
      void answer(label)
      if (query.message?.message_id) {
        bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: query.message.message_id }).catch(() => {})
      }
      if (label) void safeSend(bot, chatId, `👤 ${label}`)
    } catch (err) {
      console.error('Telegram callback error:', err)
      void answer('Erro ao salvar.')
    }
  })

  // Mensagens de lançamento (não comandos)
  bot.on('message', async (msg: any) => {
    if (!msg.text || msg.text.startsWith('/')) return

    const userId = await linkedUserId(msg.chat.id)
    if (!userId) {
      void safeSend(bot, msg.chat.id, '❌ Vincule sua conta primeiro: /vincular usuario senha')
      return
    }

    try {
      const [accountRows, categoryRows, dependentRows] = await Promise.all([
        db.select({ id: accounts.id, name: accounts.name, type: accounts.type, archived: accounts.archived })
          .from(accounts).where(eq(accounts.userId, userId)),
        db.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.userId, userId)),
        db.select({ id: dependents.id, name: dependents.name }).from(dependents).where(eq(dependents.userId, userId)),
      ])
      const activeAccounts = accountRows.filter((a) => !a.archived)

      const parsed = parseMessage(msg.text, { today: getCurrentDate(), accounts: activeAccounts })
      if (!parsed) {
        void safeSend(bot, msg.chat.id, '❓ Não entendi.\nExemplos: `150,50 ifood`, `pix 800 aluguel @maria`, `+3500 salário`. Envie /ajuda para ver tudo.', { parse_mode: 'Markdown' })
        return
      }

      // Categoria: #texto > regra automática
      const rule = (await loadRuleMatcher(userId))(parsed.description)
      let categoryId: string | null = null
      let categoryName: string | null = null
      let categoryNotFound = false
      if (parsed.categoryHint) {
        const cat = findCategoryByHint(parsed.categoryHint, categoryRows)
        if (cat) {
          categoryId = cat.id
          categoryName = cat.name
        } else {
          categoryNotFound = true
        }
      }
      if (!categoryId && rule?.categoryId) {
        categoryId = rule.categoryId
        categoryName = categoryRows.find((c) => c.id === categoryId)?.name ?? null
      }

      // Conta: nome na mensagem > regra
      const accountId = parsed.accountId ?? rule?.accountId ?? null
      const account = accountRows.find((a) => a.id === accountId) ?? null
      const paymentMethod = parsed.paymentMethod ?? (account ? (account.type === 'cartao' ? 'credito' : 'debito') : 'credito')

      // Dependente: só os que já existem (um @nome digitado errado não cria outro)
      let dependentId: string | null = null
      let dependentLabel: string | null = null
      let unknownDependent: string | null = null
      if (parsed.dependentName) {
        const wanted = normalizeText(parsed.dependentName)
        const dep = dependentRows.find((d) => normalizeText(d.name) === wanted)
        if (dep) {
          dependentId = dep.id
          dependentLabel = dep.name
        } else {
          unknownDependent = parsed.dependentName
        }
      } else if (rule?.dependentId) {
        dependentId = rule.dependentId
        dependentLabel = dependentRows.find((d) => d.id === dependentId)?.name ?? null
      }

      const created = await createTransaction(
        {
          date: parsed.date,
          description: parsed.description,
          amount: parsed.amount,
          categoryId,
          dependentId,
          accountId,
          kind: parsed.kind,
          operationType: parsed.amount < 0 ? 'reembolso' : 'despesa',
          installmentTotal: parsed.installments,
          paymentMethod,
          paid: true,
        },
        userId,
        { source: 'telegram', needsReview: !parsed.categoryHint || !categoryId, allowUncategorized: true },
      )

      const icon = parsed.kind === 'receita' ? '💵' : paymentMethod === 'credito' ? '💳' : paymentMethod === 'pix' ? '📱' : paymentMethod === 'debito' ? '👛' : '💸'
      const lines = [`✅ Lançado! ${icon} ${brl(Math.abs(parsed.amount))} — ${parsed.description}`]
      if (parsed.installments > 1) lines.push(`🔁 ${parsed.installments}x de ${brl(Math.round(Math.abs(parsed.amount) / parsed.installments))}`)
      if (parsed.amount < 0) lines.push('↩️ Reembolso')
      if (parsed.date !== getCurrentDate()) lines.push(`📅 ${ddmm(parsed.date)}`)
      if (account) lines.push(`🏦 ${account.name}`)
      lines.push(categoryName ? `🏷️ ${categoryName}` : '🏷️ Sem categoria — revise no app')
      if (categoryNotFound) lines.push(`(categoria "${parsed.categoryHint}" não encontrada)`)
      if (dependentLabel) lines.push(`👤 ${dependentLabel}`)

      if (unknownDependent) {
        const options = dependentRows.slice(0, 6)
        const key = rememberPending({ userId, transactionId: created.id, purchaseId: created.purchaseId, name: unknownDependent.slice(0, 50), options })
        const keyboard = [
          [{ text: `➕ Criar "${unknownDependent.slice(0, 30)}"`, callback_data: `dep:${key}:new` }],
          ...options.map((o, i) => [{ text: `👤 ${o.name}`, callback_data: `dep:${key}:${i}` }]),
          [{ text: 'Sem dependente', callback_data: `dep:${key}:none` }],
        ]
        lines.push(`❓ Não encontrei o dependente "${unknownDependent}". Escolha abaixo:`)
        void safeSend(bot, msg.chat.id, lines.join('\n'), { reply_markup: { inline_keyboard: keyboard } })
        return
      }

      void safeSend(bot, msg.chat.id, lines.join('\n'))
    } catch (err) {
      console.error('Telegram bot error:', err)
      const message = (err as { message?: string })?.message
      void safeSend(bot, msg.chat.id, `❌ Erro ao salvar o lançamento.${message ? ` ${message}` : ''}`)
    }
  })
}

export type NotificationKind = 'daily' | 'weekly' | 'monthly'

/**
 * Envia uma mensagem montada por `build` para cada chat vinculado que aceita
 * esse tipo de notificação. `build` devolve null quando não há nada a dizer.
 */
export async function dispatchToLinked(
  kind: NotificationKind,
  build: (userId: string) => Promise<string | null>,
): Promise<{ notified: number }> {
  if (!botInstance) return { notified: 0 }
  const column = kind === 'daily' ? telegramLinks.notifyDaily : kind === 'weekly' ? telegramLinks.notifyWeekly : telegramLinks.notifyMonthly
  const links = await db
    .select({ chatId: telegramLinks.chatId, userId: telegramLinks.userId })
    .from(telegramLinks)
    .where(eq(column, true))

  let notified = 0
  for (const link of links) {
    try {
      const text = await build(link.userId)
      if (!text) continue
      await safeSend(botInstance, Number(link.chatId), text, { parse_mode: 'Markdown' })
      notified++
    } catch (err) {
      console.error(`Falha ao enviar notificação ${kind} para chat`, link.chatId, err)
    }
  }
  return { notified }
}

/** Alertas do dia para todos os vinculados (também via POST /api/alerts/dispatch). */
export async function dispatchAlertsToAllUsers(): Promise<{ notified: number }> {
  return dispatchToLinked('daily', buildDailyDigest)
}

/** Envia uma mensagem para o Telegram vinculado ao usuário. Devolve false se não houver. */
export async function sendToUser(userId: string, text: string): Promise<boolean> {
  if (!botInstance) return false
  const links = await db.select({ chatId: telegramLinks.chatId }).from(telegramLinks).where(eq(telegramLinks.userId, userId))
  if (links.length === 0) return false
  for (const l of links) await safeSend(botInstance, Number(l.chatId), text)
  return true
}
