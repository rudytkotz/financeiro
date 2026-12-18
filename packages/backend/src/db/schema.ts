import {
  pgTable,
  uuid,
  varchar,
  boolean,
  doublePrecision,
  date,
  bigint,
  integer,
  timestamp,
  text,
  index,
  uniqueIndex,
  numeric,
  jsonb,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 50 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  isAdmin: boolean('is_admin').notNull().default(false),
  // Sobe ao trocar a senha ou "sair de todos os aparelhos": invalida tokens antigos
  tokenVersion: integer('token_version').notNull().default(0),
  // Código de confirmação pelo Telegram ao entrar
  twoFactor: boolean('two_factor').notNull().default(false),
  onboardingDone: boolean('onboarding_done').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
})

// ---------------------------------------------------------------------------
// login_events — histórico de acessos (sucesso e falha)
// ---------------------------------------------------------------------------
export const loginEvents = pgTable(
  'login_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    success: boolean('success').notNull(),
    ip: varchar('ip', { length: 64 }),
    userAgent: varchar('user_agent', { length: 255 }),
    method: varchar('method', { length: 20 }).notNull().default('senha'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    userIdx: index('login_events_user_idx').on(table.userId, table.createdAt),
  })
)

// ---------------------------------------------------------------------------
// categories
// ---------------------------------------------------------------------------
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 50 }).notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    color: varchar('color', { length: 7 }), // hex color, e.g. '#ef4444', nullable
    // 'despesa' | 'receita'
    kind: varchar('kind', { length: 10 }).notNull().default('despesa'),
    // Categoria mãe (um nível de subcategoria). Nullable.
    parentId: uuid('parent_id'),
    userId: uuid('user_id').references(() => users.id),
  },
  (table) => ({
    // Functional unique index on lower(name) for case-insensitive uniqueness.
    // Drizzle 0.30 types only accept PgColumn in .on(), so we cast the SQL
    // expression. The actual generated DDL will be correct.
    nameUniqueIdx: uniqueIndex('categories_name_lower_idx').on(
      sql`lower(${table.name})` as unknown as PgColumn
    ),
  })
)

// ---------------------------------------------------------------------------
// dependents
// ---------------------------------------------------------------------------
export const dependents = pgTable(
  'dependents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 50 }).notNull(),
    isMain: boolean('is_main').notNull().default(false), // dependente principal do usuário
    userId: uuid('user_id').references(() => users.id),
  },
  (table) => ({
    // Unique index composto: unicidade de lower(name) dentro do mesmo usuário.
    // Permite que dois usuários diferentes tenham dependentes com o mesmo nome.
    nameUserUniqueIdx: uniqueIndex('dependents_name_user_lower_idx').on(
      sql`lower(${table.name})` as unknown as PgColumn,
      table.userId as unknown as PgColumn
    ),
  })
)

// ---------------------------------------------------------------------------
// imports  (defined before transactions so FK can reference it)
// ---------------------------------------------------------------------------
export const imports = pgTable('imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  referenceMonth: varchar('reference_month', { length: 7 }).notNull(),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull(),
  transactionCount: integer('transaction_count').notNull(),
  userId: uuid('user_id').references(() => users.id),
})

// ---------------------------------------------------------------------------
// transactions
// ---------------------------------------------------------------------------
export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    date: date('date').notNull(),
    description: varchar('description', { length: 255 }).notNull(),
    // Stored as centavos. mode:'number' is safe for centavos
    // (max ~R$ 9.999.999,99 = 999_999_999 which fits in a JS number).
    amount: bigint('amount', { mode: 'number' }).notNull(),
    categoryId: uuid('category_id').references(() => categories.id), // nullable — preenchido pelo usuário
    dependentId: uuid('dependent_id').references(() => dependents.id), // nullable
    source: varchar('source', { length: 10 }).notNull(), // 'csv' | 'manual' | 'telegram' | 'pluggy'
    // 'despesa' (saída) | 'receita' (entrada). Default despesa para compatibilidade.
    kind: varchar('kind', { length: 10 }).notNull().default('despesa'),
    importId: uuid('import_id').references(() => imports.id), // nullable
    portador: varchar('portador', { length: 100 }), // nome do portador do cartão (nullable)
    paymentMethod: varchar('payment_method', { length: 20 }).notNull().default('credito'), // credito | pix | debito | dinheiro | outros
    installmentCurrent: integer('installment_current'), // parcela atual (nullable)
    installmentTotal: integer('installment_total'), // total de parcelas (nullable)
    referenceMonth: varchar('reference_month', { length: 7 }), // YYYY-MM — mês em que a transação deve aparecer
    accountId: uuid('account_id').references(() => accounts.id), // conta/carteira (nullable)
    // Par de transferência entre contas: as duas pontas compartilham o mesmo id
    transferId: uuid('transfer_id'),
    // Soft delete (lixeira): quando preenchido, a transação está "excluída"
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    // Tags livres separadas por vírgula (ex: "viagem,presente")
    tags: text('tags'),
    // Comprovante/anexo (data URL ou link) e nome original do arquivo
    attachmentUrl: text('attachment_url'),
    attachmentName: varchar('attachment_name', { length: 255 }),
    // Vínculo com o modelo recorrente que gerou esta transação (nullable)
    recurringId: uuid('recurring_id'),
    // Parcela de dívida/financiamento (debt_installment null = amortização extra)
    debtId: uuid('debt_id'),
    debtInstallment: integer('debt_installment'),
    // Identificador da compra: todas as parcelas de uma mesma compra parcelada
    // compartilham o mesmo purchaseId (null para compras à vista)
    purchaseId: uuid('purchase_id'),
    // Status: pago (true) ou a pagar / a receber (false). paidAt = data do pagamento.
    paid: boolean('paid').notNull().default(true),
    paidAt: date('paid_at'),
    // Pede revisão (lançado pelo Telegram, importado) até o usuário confirmar
    needsReview: boolean('needs_review').notNull().default(false),
    // Pagamento de fatura (transferência para o cartão): mês da fatura paga
    invoiceMonth: varchar('invoice_month', { length: 7 }),
    // Identificador externo (ex.: 'pluggy:<id>') para não importar duas vezes
    externalId: varchar('external_id', { length: 100 }),
    userId: uuid('user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    // Index on date for efficient month-based filtering
    dateIdx: index('transactions_date_idx').on(table.date),
    // Composite index for the most common query: list by month + user
    refMonthUserIdx: index('transactions_reference_month_user_idx').on(table.referenceMonth, table.userId),
    // Index on category_id for category filter queries
    categoryIdx: index('transactions_category_id_idx').on(table.categoryId),
    // Index on dependent_id for dependent partitioning queries
    dependentIdx: index('transactions_dependent_id_idx').on(table.dependentId),
    // Index on import_id for import-based queries
    importIdx: index('transactions_import_id_idx').on(table.importId),
    // Index on transfer_id to fetch both legs of a transfer
    transferIdx: index('transactions_transfer_id_idx').on(table.transferId),
    // Index on purchase_id to fetch all installments of the same purchase
    purchaseIdx: index('transactions_purchase_id_idx').on(table.purchaseId),
  })
)

// ---------------------------------------------------------------------------
// income
// ---------------------------------------------------------------------------
export const income = pgTable('income', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: varchar('month', { length: 7 }).notNull(), // YYYY-MM
  amount: bigint('amount', { mode: 'number' }).notNull(), // centavos
  accountId: uuid('account_id'), // conta onde a renda entra (nullable)
  userId: uuid('user_id').references(() => users.id),
})

// ---------------------------------------------------------------------------
// accounts — contas/carteiras (onde o dinheiro está)
// ---------------------------------------------------------------------------
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 60 }).notNull(),
    // 'corrente' | 'poupanca' | 'carteira' | 'cartao' | 'investimento' | 'outro'
    type: varchar('type', { length: 20 }).notNull().default('corrente'),
    // Saldo inicial em centavos (o saldo atual é calculado: inicial + transações)
    initialBalance: bigint('initial_balance', { mode: 'number' }).notNull().default(0),
    color: varchar('color', { length: 7 }),
    // Cartão de crédito: dia de fechamento e vencimento da fatura, e limite
    closingDay: integer('closing_day'),     // 1-31 (apenas cartão)
    dueDay: integer('due_day'),              // 1-31 (apenas cartão)
    creditLimit: bigint('credit_limit', { mode: 'number' }), // centavos (apenas cartão)
    // Conta "pai": usado para vincular um cartão de crédito à conta corrente
    // dona dele (ex: cartão Nubank → conta Nubank). Nullable e auto-referente.
    parentAccountId: uuid('parent_account_id'),
    // Dependente dono da conta (ex: conta do filho). Nullable.
    dependentId: uuid('dependent_id'),
    archived: boolean('archived').notNull().default(false),
    // Última conferência do saldo com o banco
    reconciledAt: date('reconciled_at'),
    reconciledBalance: bigint('reconciled_balance', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    userIdx: index('accounts_user_id_idx').on(table.userId),
    parentIdx: index('accounts_parent_id_idx').on(table.parentAccountId),
    dependentIdx: index('accounts_dependent_id_idx').on(table.dependentId),
  })
)

// ---------------------------------------------------------------------------
// investments — ativos de renda fixa e variável
// ---------------------------------------------------------------------------
export const investments = pgTable(
  'investments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // 'renda_variavel' | 'renda_fixa'
    type: varchar('type', { length: 20 }).notNull(),
    // Renda variável: ticker da B3 (ex: PETR4, HGLG11). Renda fixa: null
    ticker: varchar('ticker', { length: 20 }),
    // Nome do ativo (ex: 'Petrobras PN' ou 'CDB Banco XP 110% CDI')
    name: varchar('name', { length: 120 }).notNull(),
    // Subtipo para renda variável: 'acao' | 'fii' | 'etf' | 'bdr'
    // Subtipo para renda fixa: 'cdb' | 'tesouro' | 'lci' | 'lca' | 'debenture' | 'outro'
    assetClass: varchar('asset_class', { length: 20 }),

    // --- Campos específicos de renda fixa ---
    // Valor aplicado em centavos (renda fixa)
    investedAmount: bigint('invested_amount', { mode: 'number' }),
    // Data de aplicação (renda fixa)
    applicationDate: date('application_date'),
    // Data de vencimento (renda fixa)
    maturityDate: date('maturity_date'),
    // Tipo de rentabilidade: 'pos_cdi' | 'prefixado' | 'ipca_mais'
    rateType: varchar('rate_type', { length: 20 }),
    // Taxa contratada: para pos_cdi = % do CDI (ex: 110.00); prefixado/ipca = % a.a.
    // Armazenada como basis points * 100 (ex: 110.00% = 11000) para precisão
    rateValue: integer('rate_value'),
    // Tesouro Direto: nome do título (ex: 'Tesouro IPCA+') e quantidade de títulos,
    // para usar o preço oficial (marcação a mercado)
    bondType: varchar('bond_type', { length: 60 }),
    bondQuantity: doublePrecision('bond_quantity'),

    // Conta/corretora onde o ativo está custodiado (nullable)
    accountId: uuid('account_id'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    userIdx: index('investments_user_id_idx').on(table.userId),
    tickerIdx: index('investments_ticker_idx').on(table.ticker),
    accountIdx: index('investments_account_id_idx').on(table.accountId),
  })
)

// ---------------------------------------------------------------------------
// investment_transactions — operações de compra/venda (renda variável)
// ---------------------------------------------------------------------------
export const investmentTransactions = pgTable(
  'investment_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    investmentId: uuid('investment_id').notNull().references(() => investments.id, { onDelete: 'cascade' }),
    // 'compra' | 'venda' | 'desdobramento' (quantity = fator) | 'bonificacao'
    operation: varchar('operation', { length: 15 }).notNull(),
    // double precision: permite quantidades fracionadas (cripto, frações de ações)
    quantity: doublePrecision('quantity').notNull(),
    // Preço unitário em centavos
    unitPrice: bigint('unit_price', { mode: 'number' }).notNull(),
    // Taxas/corretagem em centavos (opcional)
    fees: bigint('fees', { mode: 'number' }).notNull().default(0),
    date: date('date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    investmentIdx: index('investment_transactions_investment_id_idx').on(table.investmentId),
    userIdx: index('investment_transactions_user_id_idx').on(table.userId),
  })
)

// ---------------------------------------------------------------------------
// investment_dividends — proventos recebidos (dividendos, JCP, rendimentos FII)
// ---------------------------------------------------------------------------
export const investmentDividends = pgTable(
  'investment_dividends',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    investmentId: uuid('investment_id').notNull().references(() => investments.id, { onDelete: 'cascade' }),
    // 'dividendo' | 'jcp' | 'rendimento' (FII)
    kind: varchar('kind', { length: 15 }).notNull().default('dividendo'),
    // Valor total recebido em centavos
    amount: bigint('amount', { mode: 'number' }).notNull(),
    date: date('date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    investmentIdx: index('investment_dividends_investment_id_idx').on(table.investmentId),
    userIdx: index('investment_dividends_user_id_idx').on(table.userId),
  })
)

// ---------------------------------------------------------------------------
// portfolio_snapshots — fotos mensais do patrimônio (evolução real)
// ---------------------------------------------------------------------------
export const portfolioSnapshots = pgTable(
  'portfolio_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    month: varchar('month', { length: 7 }).notNull(), // YYYY-MM
    totalInvested: bigint('total_invested', { mode: 'number' }).notNull(),
    totalCurrent: bigint('total_current', { mode: 'number' }).notNull(),
    rendaVariavel: bigint('renda_variavel', { mode: 'number' }).notNull().default(0),
    rendaFixa: bigint('renda_fixa', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    // Um snapshot por mês por usuário
    monthUserUniqueIdx: uniqueIndex('portfolio_snapshots_month_user_idx').on(table.month, table.userId),
  })
)

// ---------------------------------------------------------------------------
// allocation_targets — metas de alocação por classe (rebalanceamento)
// ---------------------------------------------------------------------------
export const allocationTargets = pgTable(
  'allocation_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // 'acao' | 'fii' | 'etf' | 'bdr' | 'renda_fixa'
    assetClass: varchar('asset_class', { length: 20 }).notNull(),
    // % alvo * 100 (ex: 40.00% = 4000)
    targetPct: integer('target_pct').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    classUserUniqueIdx: uniqueIndex('allocation_targets_class_user_idx').on(table.assetClass, table.userId),
  })
)

// ---------------------------------------------------------------------------
// recurring_transactions — modelos de transações recorrentes / contas a pagar
// ---------------------------------------------------------------------------
export const recurringTransactions = pgTable(
  'recurring_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    description: varchar('description', { length: 255 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(), // centavos
    kind: varchar('kind', { length: 10 }).notNull().default('despesa'), // 'despesa' | 'receita'
    categoryId: uuid('category_id').references(() => categories.id),
    accountId: uuid('account_id').references(() => accounts.id),
    dependentId: uuid('dependent_id').references(() => dependents.id),
    paymentMethod: varchar('payment_method', { length: 20 }).notNull().default('credito'),
    // Dia do mês em que vence/ocorre (1-31; ajustado para o último dia se o mês for menor)
    dayOfMonth: integer('day_of_month').notNull(),
    // Período de vigência
    startMonth: varchar('start_month', { length: 7 }).notNull(), // YYYY-MM
    endMonth: varchar('end_month', { length: 7 }),               // YYYY-MM (nullable = sem fim)
    active: boolean('active').notNull().default(true),
    // Renda principal do usuário (substitui a antiga "renda fixa mensal")
    isMainIncome: boolean('is_main_income').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    userIdx: index('recurring_transactions_user_id_idx').on(table.userId),
  })
)

// ---------------------------------------------------------------------------
// budgets — orçamento (teto) por categoria por mês
// ---------------------------------------------------------------------------
export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoryId: uuid('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(), // YYYY-MM
    // Teto planejado em centavos
    amount: bigint('amount', { mode: 'number' }).notNull(),
    // Sobra do mês passa para o seguinte (estilo YNAB)
    rollover: boolean('rollover').notNull().default(false),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    // Um orçamento por categoria/mês/usuário
    uniqueIdx: uniqueIndex('budgets_category_month_user_idx').on(table.categoryId, table.month, table.userId),
    userMonthIdx: index('budgets_user_month_idx').on(table.userId, table.month),
  })
)

// ---------------------------------------------------------------------------
// budget_caps — teto geral de gastos do mês (vale até ser alterado)
// ---------------------------------------------------------------------------
export const budgetCaps = pgTable(
  'budget_caps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    month: varchar('month', { length: 7 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => ({
    userMonthIdx: uniqueIndex('budget_caps_user_month_idx').on(table.userId, table.month),
  })
)

// ---------------------------------------------------------------------------
// goals — metas financeiras (reserva, objetivos) com aportes
// ---------------------------------------------------------------------------
export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 80 }).notNull(),
    targetAmount: bigint('target_amount', { mode: 'number' }).notNull(), // centavos
    // Valor já guardado, atualizado pelos aportes
    currentAmount: bigint('current_amount', { mode: 'number' }).notNull().default(0),
    targetDate: date('target_date'), // prazo (nullable)
    color: varchar('color', { length: 7 }),
    // Conta vinculada: quando presente, o progresso usa o saldo real da conta
    accountId: uuid('account_id'),
    archived: boolean('archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    userIdx: index('goals_user_id_idx').on(table.userId),
    accountIdx: index('goals_account_id_idx').on(table.accountId),
  })
)

// ---------------------------------------------------------------------------
// goal_contributions — aportes/retiradas de uma meta
// ---------------------------------------------------------------------------
export const goalContributions = pgTable(
  'goal_contributions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    goalId: uuid('goal_id').notNull().references(() => goals.id, { onDelete: 'cascade' }),
    amount: bigint('amount', { mode: 'number' }).notNull(), // centavos (positivo=aporte, negativo=retirada)
    date: date('date').notNull(),
    note: varchar('note', { length: 120 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (table) => ({
    goalIdx: index('goal_contributions_goal_id_idx').on(table.goalId),
  })
)

// ---------------------------------------------------------------------------
// telegram_links (vinculo chat_id → user)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// categorization_rules — "se a descrição contém X, então categoria/dependente/conta"
// ---------------------------------------------------------------------------

export const categorizationRules = pgTable(
  'categorization_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchText: varchar('match_text', { length: 100 }).notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    dependentId: uuid('dependent_id').references(() => dependents.id, { onDelete: 'set null' }),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => ({
    userIdx: index('categorization_rules_user_idx').on(table.userId),
  })
)

// ---------------------------------------------------------------------------
// debts — dívidas, empréstimos e financiamentos (Price/SAC)
// ---------------------------------------------------------------------------
export const debts = pgTable(
  'debts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 80 }).notNull(),
    // 'financiamento' | 'emprestimo' | 'outro'
    kind: varchar('kind', { length: 20 }).notNull().default('emprestimo'),
    principal: bigint('principal', { mode: 'number' }).notNull(), // centavos
    monthlyRate: numeric('monthly_rate', { precision: 10, scale: 6 }).notNull().default('0'), // % ao mês
    installments: integer('installments').notNull(),
    system: varchar('system', { length: 10 }).notNull().default('price'), // 'price' | 'sac'
    firstDueDate: date('first_due_date').notNull(),
    paidBefore: integer('paid_before').notNull().default(0), // parcelas já pagas antes de cadastrar
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    prepayments: jsonb('prepayments').$type<{ afterInstallment: number; amount: number; mode: 'prazo' | 'parcela'; date: string }[]>().notNull().default([]),
    archived: boolean('archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => ({
    userIdx: index('debts_user_idx').on(table.userId),
  })
)

// ---------------------------------------------------------------------------
// import_templates — mapeamento de colunas de CSV por banco (salvo pelo usuário)
// ---------------------------------------------------------------------------
export const importTemplates = pgTable(
  'import_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 60 }).notNull(),
    signature: text('signature').notNull(),
    mapping: jsonb('mapping').$type<Record<string, string | boolean | null>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => ({
    userSigIdx: uniqueIndex('import_templates_user_sig_idx').on(table.userId, table.signature),
  })
)

// ---------------------------------------------------------------------------
// account_shares — o dono dá acesso às suas finanças para outro usuário
// ---------------------------------------------------------------------------
export const accountShares = pgTable(
  'account_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    permission: varchar('permission', { length: 10 }).notNull().default('ver'), // 'ver' | 'editar'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    ownerMemberIdx: uniqueIndex('account_shares_owner_member_idx').on(table.ownerId, table.memberId),
    memberIdx: index('account_shares_member_idx').on(table.memberId),
  })
)

export const telegramLinks = pgTable('telegram_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  chatId: varchar('chat_id', { length: 50 }).notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  // Preferências de notificação (alertas diários, resumo semanal e mensal)
  notifyDaily: boolean('notify_daily').notNull().default(true),
  notifyWeekly: boolean('notify_weekly').notNull().default(true),
  notifyMonthly: boolean('notify_monthly').notNull().default(true),
})

// ---------------------------------------------------------------------------
// job_runs — última execução de cada rotina agendada (evita envio duplicado)
// ---------------------------------------------------------------------------
export const jobRuns = pgTable('job_runs', {
  job: varchar('job', { length: 40 }).primaryKey(),
  lastRun: varchar('last_run', { length: 10 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

// ---------------------------------------------------------------------------
// Type inference helpers (used by services)
// ---------------------------------------------------------------------------
export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

export type Category = typeof categories.$inferSelect
export type NewCategory = typeof categories.$inferInsert

export type Dependent = typeof dependents.$inferSelect
export type NewDependent = typeof dependents.$inferInsert

export type Import = typeof imports.$inferSelect
export type NewImport = typeof imports.$inferInsert

export type Transaction = typeof transactions.$inferSelect
export type NewTransaction = typeof transactions.$inferInsert

export type Income = typeof income.$inferSelect
export type NewIncome = typeof income.$inferInsert

export type Account = typeof accounts.$inferSelect
export type NewAccount = typeof accounts.$inferInsert

export type Investment = typeof investments.$inferSelect
export type NewInvestment = typeof investments.$inferInsert

export type InvestmentTransaction = typeof investmentTransactions.$inferSelect
export type NewInvestmentTransaction = typeof investmentTransactions.$inferInsert

export type InvestmentDividend = typeof investmentDividends.$inferSelect
export type NewInvestmentDividend = typeof investmentDividends.$inferInsert

export type PortfolioSnapshot = typeof portfolioSnapshots.$inferSelect
export type NewPortfolioSnapshot = typeof portfolioSnapshots.$inferInsert

export type AllocationTarget = typeof allocationTargets.$inferSelect
export type NewAllocationTarget = typeof allocationTargets.$inferInsert

export type Budget = typeof budgets.$inferSelect
export type NewBudget = typeof budgets.$inferInsert

export type RecurringTransaction = typeof recurringTransactions.$inferSelect
export type NewRecurringTransaction = typeof recurringTransactions.$inferInsert

export type Goal = typeof goals.$inferSelect
export type NewGoal = typeof goals.$inferInsert

export type GoalContribution = typeof goalContributions.$inferSelect
export type NewGoalContribution = typeof goalContributions.$inferInsert

export type CategorizationRule = typeof categorizationRules.$inferSelect
export type NewCategorizationRule = typeof categorizationRules.$inferInsert

// ---------------------------------------------------------------------------
// price_alerts — avisar no Telegram quando um ativo passar de um preço
// ---------------------------------------------------------------------------
export const priceAlerts = pgTable(
  'price_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    investmentId: uuid('investment_id').notNull().references(() => investments.id, { onDelete: 'cascade' }),
    // 'acima' | 'abaixo'
    direction: varchar('direction', { length: 10 }).notNull(),
    targetPrice: bigint('target_price', { mode: 'number' }).notNull(), // centavos
    active: boolean('active').notNull().default(true),
    triggeredAt: timestamp('triggered_at', { withTimezone: true }),
    triggeredPrice: bigint('triggered_price', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    userIdx: index('price_alerts_user_id_idx').on(table.userId),
  })
)
export type PriceAlert = typeof priceAlerts.$inferSelect

// ---------------------------------------------------------------------------
// pluggy_accounts — contas do banco lidas pela Pluggy (acesso pessoal) e a
// conta do app onde os lançamentos entram
// ---------------------------------------------------------------------------
export const pluggyAccounts = pgTable(
  'pluggy_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    itemId: varchar('item_id', { length: 64 }).notNull(),
    pluggyAccountId: varchar('pluggy_account_id', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    // 'BANK' | 'CREDIT'
    type: varchar('type', { length: 20 }).notNull(),
    subtype: varchar('subtype', { length: 40 }),
    number: varchar('number', { length: 40 }),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    userIdx: index('pluggy_accounts_user_id_idx').on(table.userId),
    pluggyIdx: uniqueIndex('pluggy_accounts_user_pluggy_idx').on(table.userId, table.pluggyAccountId),
  })
)
export type PluggyAccount = typeof pluggyAccounts.$inferSelect
