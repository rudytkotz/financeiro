import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { eq, sql } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { db } from '../db/index.js'
import { users } from '../db/schema.js'
import { recordLogin, createChallenge, verifyChallenge, MIN_PASSWORD } from '../services/securityService.js'
import { sendToUser } from '../services/telegramBot.js'

const registerSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    properties: {
      username: { type: 'string', minLength: 3, maxLength: 50 },
      password: { type: 'string', minLength: MIN_PASSWORD, maxLength: 100 },
    },
    additionalProperties: false,
  },
} as const

// No login a senha antiga (de antes da regra de 8 caracteres) continua valendo
const loginSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 50 },
      password: { type: 'string', minLength: 1, maxLength: 100 },
    },
    additionalProperties: false,
  },
} as const

const verifySchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'code'],
    properties: {
      challengeId: { type: 'string', minLength: 10, maxLength: 64 },
      code: { type: 'string', minLength: 4, maxLength: 10 },
    },
    additionalProperties: false,
  },
} as const

// Limite mais rígido para rotas de autenticação (anti brute-force)
const authRateLimit = {
  config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
}

function client(request: FastifyRequest) {
  return { ip: request.ip, ua: String(request.headers['user-agent'] ?? '') }
}

const authRoutes: FastifyPluginAsync = async (app) => {
  type U = { id: string; username: string; isAdmin: boolean; tokenVersion: number; onboardingDone: boolean }
  const issue = (u: U) => ({
    token: app.jwt.sign({ id: u.id, username: u.username, isAdmin: u.isAdmin, tv: u.tokenVersion }),
    user: { id: u.id, username: u.username, isAdmin: u.isAdmin, onboardingDone: u.onboardingDone },
  })

  // POST /api/auth/register
  app.post('/api/auth/register', { ...authRateLimit, schema: registerSchema }, async (request, reply) => {
    const { username, password } = request.body as { username: string; password: string }

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.username}) = lower(${username.trim()})`)
      .limit(1)

    if (existing) {
      return reply.status(409).send({ code: 'DUPLICATE_USER', message: 'Usuário já existe.' })
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const [user] = await db
      .insert(users)
      .values({ username: username.trim(), passwordHash, isAdmin: false })
      .returning()

    const { ip, ua } = client(request)
    await recordLogin(user.id, true, ip, ua, 'cadastro')
    return reply.status(201).send(issue(user))
  })

  // POST /api/auth/login
  app.post('/api/auth/login', { ...authRateLimit, schema: loginSchema }, async (request, reply) => {
    const { username, password } = request.body as { username: string; password: string }
    const { ip, ua } = client(request)

    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = lower(${username.trim()})`)
      .limit(1)

    if (!user) {
      return reply.status(401).send({ code: 'INVALID_CREDENTIALS', message: 'Usuário ou senha inválidos.' })
    }

    const valid = await bcrypt.compare(password, user.passwordHash)
    if (!valid) {
      await recordLogin(user.id, false, ip, ua)
      return reply.status(401).send({ code: 'INVALID_CREDENTIALS', message: 'Usuário ou senha inválidos.' })
    }

    // Confirmação em duas etapas: código pelo Telegram
    if (user.twoFactor) {
      const { challengeId, code } = createChallenge(user.id)
      const sent = await sendToUser(user.id, `🔐 Seu código para entrar no Financeiro: ${code}\nVale por 5 minutos. Se não foi você, troque sua senha.`)
      if (sent) return reply.send({ twoFactor: true, challengeId })
      // Bot fora do ar: não trava o acesso, mas registra
      console.warn('2FA ativo, mas o Telegram não está disponível; login liberado só com a senha.')
    }

    await recordLogin(user.id, true, ip, ua)
    return reply.send(issue(user))
  })

  // POST /api/auth/login/verify — segunda etapa (código do Telegram)
  app.post('/api/auth/login/verify', { ...authRateLimit, schema: verifySchema }, async (request, reply) => {
    const { challengeId, code } = request.body as { challengeId: string; code: string }
    const { ip, ua } = client(request)
    let userId: string
    try {
      userId = verifyChallenge(challengeId, code)
    } catch (err) {
      const e = err as { statusCode: number; code: string; message: string }
      return reply.status(e.statusCode).send({ code: e.code, message: e.message })
    }
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
    if (!user) return reply.status(401).send({ code: 'INVALID_CREDENTIALS', message: 'Usuário não encontrado.' })
    await recordLogin(user.id, true, ip, ua, 'senha+telegram')
    return reply.send(issue(user))
  })

  // GET /api/auth/me — get current user from token
  app.get('/api/auth/me', async (request, reply) => {
    try {
      await request.jwtVerify()
      const payload = request.user as { id: string; username: string; isAdmin: boolean }
      const [u] = await db.select({ onboardingDone: users.onboardingDone }).from(users).where(eq(users.id, payload.id)).limit(1)
      return reply.send({ id: payload.id, username: payload.username, isAdmin: payload.isAdmin, onboardingDone: u?.onboardingDone ?? true })
    } catch {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Token inválido.' })
    }
  })
}

export default authRoutes
