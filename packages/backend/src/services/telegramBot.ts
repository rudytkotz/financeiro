import * as TelegramBotModule from 'node-telegram-bot-api'
// Handle both default and named exports (CJS/ESM interop)
const TelegramBot = (TelegramBotModule as any).default ?? TelegramBotModule
import { eq, and, sql } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { db } from '../db/index.js'
import { todayISO, currentMonthISO } from '../lib/dates.js'
import { users, telegramLinks, transactions, dependents } from '../db/schema.js'
import { getAlerts, formatAlertsMessage } from './alertService.js'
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

const PAYMENT_PREFIXES: Record<string, string> = {
  pix: 'pix',
  deb: 'debito',
  debito: 'debito',
  din: 'dinheiro',
  dinheiro: 'dinheiro',
  cred: 'credito',
  credito: 'credito',
}

// Data/mês no fuso de Brasília (o servidor roda em UTC)
const getCurrentMonth = currentMonthISO
const getCurrentDate = todayISO

/**
 * Parse a transaction message.
 * Formats:
 *   150,50 ifood
 *   150,50 ifood @maria
 *   pix 800 aluguel
 *   pix 800 aluguel @joao
 *   -50 reembolso uber
 *   deb 25,90 padaria @filho
 */
function parseMessage(text: string): { amount: number; description: string; paymentMethod: string; dependentName: string | null } | null {
  const parts = text.trim().split(/\s+/)
  if (parts.length < 2) return null

  let paymentMethod = 'credito'
  let startIdx = 0

  // Check if first word is a payment type prefix
  const firstLower = parts[0].toLowerCase()
  if (PAYMENT_PREFIXES[firstLower]) {
    paymentMethod = PAYMENT_PREFIXES[firstLower]
    startIdx = 1
  }

  if (parts.length <= startIdx) return null

  // Next part should be the amount
  const amountStr = parts[startIdx].replace(/\./g, '').replace(',', '.')
  const amount = Number(amountStr)
  if (isNaN(amount) || amount === 0) return null

  // Rest is description + optional @dependente
  const restParts = parts.slice(startIdx + 1)
  let dependentName: string | null = null
  const descParts: string[] = []

  for (const part of restParts) {
    if (part.startsWith('@')) {
      dependentName = part.slice(1) // remove @
    } else {
      descParts.push(part)
    }
  }

  const description = descParts.join(' ')
  if (!description) return null

  return {
    amount: Math.round(amount * 100),
    description,
    paymentMethod,
    dependentName,
  }
}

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
  bot.onText(/\/start/, (msg: any) => {
    void safeSend(bot, msg.chat.id,
      `🏦 *Financeiro Bot*\n\n` +
      `Comandos:\n` +
      `• /vincular usuario senha — vincular conta\n` +
      `• /desvincular — remover vínculo\n` +
      `• /status — ver conta vinculada\n` +
      `• /alertas — ver seus alertas financeiros\n` +
      `• /novasenha novaSenha — redefinir sua senha\n\n` +
      `Para lançar transação, envie:\n` +
      `• \`150,50 ifood\` — crédito\n` +
      `• \`pix 800 aluguel\` — pix\n` +
      `• \`deb 25,90 padaria\` — débito\n` +
      `• \`din 10 estacionamento\` — dinheiro\n` +
      `• \`-50 reembolso\` — valor negativo\n` +
      `• \`150 ifood @maria\` — com dependente\n\n` +
      `Use @nome no final para atribuir a um dependente.`,
      { parse_mode: 'Markdown' }
    )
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

    if (newPassword.length < 4 || newPassword.length > 100) {
      void safeSend(bot, msg.chat.id, '❌ A senha deve ter entre 4 e 100 caracteres.')
      return
    }

    try {
      const passwordHash = await bcrypt.hash(newPassword, 10)
      await db.update(users).set({ passwordHash }).where(eq(users.id, link.userId))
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

  // Transaction messages (not commands)
  bot.on('message', async (msg: any) => {
    if (!msg.text || msg.text.startsWith('/')) return

    const chatId = String(msg.chat.id)

    // Get linked user
    const [link] = await db
      .select({ userId: telegramLinks.userId })
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, chatId))
      .limit(1)

    if (!link) {
      void safeSend(bot, msg.chat.id, '❌ Vincule sua conta primeiro: /vincular usuario senha')
      return
    }

    // Parse message
    const parsed = parseMessage(msg.text)
    if (!parsed) {
      void safeSend(bot, msg.chat.id, '❓ Formato inválido.\nExemplo: `150,50 ifood` ou `pix 800 aluguel @maria`', { parse_mode: 'Markdown' })
      return
    }

    // Resolve dependent if specified
    let dependentId: string | null = null
    if (parsed.dependentName) {
      const [dep] = await db
        .select({ id: dependents.id })
        .from(dependents)
        .where(and(eq(dependents.userId, link.userId), sql`lower(${dependents.name}) = lower(${parsed.dependentName})`))
        .limit(1)

      if (dep) {
        dependentId = dep.id
      } else {
        // Auto-create dependent
        const [created] = await db
          .insert(dependents)
          .values({ name: parsed.dependentName, userId: link.userId })
          .returning()
        dependentId = created.id
      }
    }

    // Insert transaction
    try {
      await db.insert(transactions).values({
        date: getCurrentDate(),
        description: parsed.description,
        amount: parsed.amount,
        categoryId: null,
        dependentId,
        source: 'manual',
        importId: null,
        paymentMethod: parsed.paymentMethod,
        referenceMonth: getCurrentMonth(),
        userId: link.userId,
      })

      const formattedAmount = (parsed.amount / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
      const typeLabel = parsed.paymentMethod === 'credito' ? '💳' : parsed.paymentMethod === 'pix' ? '📱' : parsed.paymentMethod === 'debito' ? '👛' : '💵'
      const depLabel = parsed.dependentName ? ` → ${parsed.dependentName}` : ''

      void safeSend(bot, msg.chat.id,
        `✅ Lançado!\n${typeLabel} ${formattedAmount} — ${parsed.description}${depLabel}`,
      )
    } catch (err) {
      console.error('Telegram bot error:', err)
      void safeSend(bot, msg.chat.id, '❌ Erro ao salvar transação. Tente novamente.')
    }
  })
}

/**
 * Envia os alertas atuais para todos os usuários com chat do Telegram vinculado.
 * Só envia mensagem se houver ao menos um alerta (evita spam diário).
 * Retorna quantos usuários receberam alerta.
 *
 * Pode ser disparado por um agendador externo via `POST /api/alerts/dispatch`.
 */
export async function dispatchAlertsToAllUsers(): Promise<{ notified: number }> {
  if (!botInstance) return { notified: 0 }

  const links = await db
    .select({ chatId: telegramLinks.chatId, userId: telegramLinks.userId })
    .from(telegramLinks)

  let notified = 0
  for (const link of links) {
    try {
      const alerts = await getAlerts(link.userId)
      if (alerts.length === 0) continue
      await botInstance.sendMessage(Number(link.chatId), formatAlertsMessage(alerts), { parse_mode: 'Markdown' })
      notified++
    } catch (err) {
      console.error('Falha ao enviar alertas para chat', link.chatId, err)
    }
  }
  return { notified }
}
