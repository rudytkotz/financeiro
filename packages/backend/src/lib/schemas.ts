import { z } from 'zod'

// ---------------------------------------------------------------------------
// Primitivos reutilizáveis
// ---------------------------------------------------------------------------

const dateISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve estar no formato YYYY-MM-DD.')
const month = z.string().regex(/^\d{4}-\d{2}$/, 'Mês deve estar no formato YYYY-MM.')
const uuid = z.string().uuid('Identificador inválido.')
const paymentMethod = z.enum(['credito', 'pix', 'debito', 'dinheiro', 'outros'])
const operationType = z.enum(['despesa', 'reembolso'])
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida. Use formato hex (#rrggbb).')

// ---------------------------------------------------------------------------
// Transações
// ---------------------------------------------------------------------------

const tags = z.string().trim().max(255).nullable().optional()
const attachmentUrl = z.string().max(2_000_000).nullable().optional()
const attachmentName = z.string().trim().max(255).nullable().optional()

export const createTransactionSchema = z.object({
  date: dateISO,
  description: z.string().trim().min(1, 'A descrição é obrigatória.').max(255),
  amount: z.number().int().refine((n) => n !== 0, 'O valor não pode ser zero.'),
  categoryId: uuid,
  dependentId: uuid.nullable().optional(),
  accountId: uuid.nullable().optional(),
  operationType: operationType.optional(),
  kind: z.enum(['despesa', 'receita']).optional(),
  installmentTotal: z.number().int().min(1).max(24).optional(),
  paymentMethod: paymentMethod.optional(),
  tags,
  attachmentUrl,
  attachmentName,
  paid: z.boolean().optional(),
})

export const updateTransactionSchema = z.object({
  date: dateISO.optional(),
  description: z.string().trim().min(1).max(255).optional(),
  amount: z.number().int().refine((n) => n !== 0, 'O valor não pode ser zero.').optional(),
  categoryId: uuid.nullable().optional(),
  dependentId: uuid.nullable().optional(),
  accountId: uuid.nullable().optional(),
  paymentMethod: paymentMethod.optional(),
  operationType: operationType.optional(),
  kind: z.enum(['despesa', 'receita']).optional(),
  tags,
  attachmentUrl,
  attachmentName,
  paid: z.boolean().optional(),
  paidAt: dateISO.nullable().optional(),
})

export const payTransactionSchema = z.object({
  paidAt: dateISO.optional(),
  amount: z.number().int().refine((n) => n !== 0, 'O valor não pode ser zero.').optional(),
  accountId: uuid.nullable().optional(),
})

export const billsQuerySchema = z.object({
  days: z.coerce.number().int().min(0).max(90).optional(),
})

export const reviewBatchSchema = z.object({
  ids: z.array(uuid).min(1).max(1000),
  categoryId: uuid.nullable().optional(),
  dependentId: uuid.nullable().optional(),
})

// ---------------------------------------------------------------------------
// Regras de categorização
// ---------------------------------------------------------------------------

export const createRuleSchema = z
  .object({
    matchText: z.string().trim().min(2, 'O texto da regra deve ter pelo menos 2 caracteres.').max(100),
    categoryId: uuid.nullable().optional(),
    dependentId: uuid.nullable().optional(),
    accountId: uuid.nullable().optional(),
  })
  .refine((r) => r.categoryId || r.dependentId || r.accountId, 'Escolha ao menos uma ação: categoria, dependente ou conta.')

export const updateRuleSchema = z.object({
  matchText: z.string().trim().min(2).max(100).optional(),
  categoryId: uuid.nullable().optional(),
  dependentId: uuid.nullable().optional(),
  accountId: uuid.nullable().optional(),
})

export const applyRulesSchema = z.object({
  onlyUncategorized: z.boolean().optional(),
})

// ---------------------------------------------------------------------------
// Fatura do cartão
// ---------------------------------------------------------------------------

export const payInvoiceSchema = z.object({
  month: month,
  fromAccountId: uuid,
  amount: z.number().int().positive('O valor deve ser maior que zero.').optional(),
  date: dateISO.optional(),
})

export const invoicesQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(12).optional(),
})

export const associateDependentSchema = z.object({
  dependentId: uuid.nullable(),
  force: z.boolean().optional(),
})

export const createTransferSchema = z.object({
  fromAccountId: uuid,
  toAccountId: uuid,
  amount: z.number().int().positive('O valor deve ser maior que zero.'),
  date: dateISO,
  description: z.string().trim().max(255).optional(),
})

export const listTransactionsQuerySchema = z.object({
  month: month.optional(),
  categoryId: uuid.optional(),
  startDate: dateISO.optional(),
  endDate: dateISO.optional(),
  sort: z.enum(['amount_desc', 'date_desc']).optional(),
})

export const monthQuerySchema = z.object({
  month: month,
})

export const dashboardQuerySchema = z.object({
  month: month,
  // Lista separada por vírgula: 'none' = pessoal (sem dependente); uuid = dependente.
  // Ex.: "none,<uuid1>,<uuid2>". Vazio/ausente = todos.
  dependentId: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []))
    .pipe(z.array(z.union([z.literal('none'), uuid])).max(100)),
  paymentMethod: paymentMethod.optional(),
})

// ---------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'O nome da categoria é obrigatório.').max(50),
  color: hexColor.nullable().optional(),
  kind: z.enum(['despesa', 'receita']).optional(),
  parentId: uuid.nullable().optional(),
})

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(50),
  color: hexColor.nullable().optional(),
  kind: z.enum(['despesa', 'receita']).optional(),
  parentId: uuid.nullable().optional(),
})

// ---------------------------------------------------------------------------
// Contas / carteiras
// ---------------------------------------------------------------------------

const accountType = z.enum(['corrente', 'poupanca', 'carteira', 'cartao', 'investimento', 'outro'])
const day = z.number().int().min(1).max(31)

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'O nome da conta é obrigatório.').max(60),
  type: accountType.optional(),
  initialBalance: z.number().int().optional(),
  color: hexColor.nullable().optional(),
  closingDay: day.nullable().optional(),
  dueDay: day.nullable().optional(),
  creditLimit: z.number().int().nonnegative().nullable().optional(),
  // Conta pai (ex: cartão vinculado a uma conta corrente). Opcional.
  parentAccountId: uuid.nullable().optional(),
  // Dependente dono da conta. Opcional.
  dependentId: uuid.nullable().optional(),
})

export const updateAccountSchema = createAccountSchema.partial().extend({
  archived: z.boolean().optional(),
})

export const invoiceQuerySchema = z.object({
  accountId: uuid,
  month: month,
})

// ---------------------------------------------------------------------------
// Dependentes
// ---------------------------------------------------------------------------

export const createDependentSchema = z.object({
  name: z.string().trim().min(1, 'O nome do dependente é obrigatório.').max(50),
})

// ---------------------------------------------------------------------------
// Renda
// ---------------------------------------------------------------------------

export const setIncomeSchema = z.object({
  amount: z.number().int().min(1).max(99_999_999_999),
  accountId: uuid.nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
})

// ---------------------------------------------------------------------------
// Orçamento
// ---------------------------------------------------------------------------

export const setBudgetSchema = z.object({
  categoryId: uuid,
  month: month,
  amount: z.number().int().min(0).max(99_999_999_999),
  rollover: z.boolean().optional(),
})

export const setBudgetCapSchema = z.object({
  month: month,
  amount: z.number().int().min(0).max(99_999_999_999),
})

// ---------------------------------------------------------------------------
// Recorrentes
// ---------------------------------------------------------------------------

export const createRecurringSchema = z.object({
  description: z.string().trim().min(1, 'A descrição é obrigatória.').max(255),
  amount: z.number().int().positive('O valor deve ser maior que zero.'),
  kind: z.enum(['despesa', 'receita']).optional(),
  categoryId: uuid.nullable().optional(),
  accountId: uuid.nullable().optional(),
  dependentId: uuid.nullable().optional(),
  paymentMethod: paymentMethod.optional(),
  dayOfMonth: z.number().int().min(1).max(31),
  startMonth: month,
  endMonth: month.nullable().optional(),
})

export const updateRecurringSchema = createRecurringSchema.partial().extend({
  active: z.boolean().optional(),
})

// ---------------------------------------------------------------------------
// Metas financeiras
// ---------------------------------------------------------------------------

export const createGoalSchema = z.object({
  name: z.string().trim().min(1, 'O nome da meta é obrigatório.').max(80),
  targetAmount: z.number().int().positive('O valor alvo deve ser maior que zero.'),
  targetDate: dateISO.nullable().optional(),
  color: hexColor.nullable().optional(),
  accountId: uuid.nullable().optional(),
})

export const updateGoalSchema = createGoalSchema.partial().extend({
  archived: z.boolean().optional(),
})

export const addContributionSchema = z.object({
  amount: z.number().int().refine((n) => n !== 0, 'O valor não pode ser zero.'),
  date: dateISO,
  note: z.string().trim().max(120).nullable().optional(),
  fromAccountId: uuid.nullable().optional(),
})

// ---------------------------------------------------------------------------
// Params comuns
// ---------------------------------------------------------------------------

export const idParamSchema = z.object({ id: uuid })
export const monthParamSchema = z.object({ month })

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export const createUserSchema = z.object({
  username: z.string().trim().min(3, 'Usuário deve ter ao menos 3 caracteres.').max(50),
  password: z.string().min(4, 'Senha deve ter ao menos 4 caracteres.').max(100),
})

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const authSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(4).max(100),
})

// ---------------------------------------------------------------------------
// Dívidas e financiamentos
// ---------------------------------------------------------------------------
export const createDebtSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['financiamento', 'emprestimo', 'outro']).optional(),
  principal: z.number().int().min(1).max(99_999_999_999),
  monthlyRate: z.number().min(0).max(30),
  installments: z.number().int().min(1).max(600),
  system: z.enum(['price', 'sac']).optional(),
  firstDueDate: dateISO,
  paidBefore: z.number().int().min(0).max(599).optional(),
  accountId: uuid.nullable().optional(),
  categoryId: uuid.nullable().optional(),
})

export const updateDebtSchema = createDebtSchema.partial().extend({ archived: z.boolean().optional() })

export const prepaymentSchema = z.object({
  amount: z.number().int().min(1).max(99_999_999_999),
  mode: z.enum(['prazo', 'parcela']),
  date: dateISO.optional(),
  fromAccountId: uuid.nullable().optional(),
})

export const reconcileSchema = z.object({
  balance: z.number().int().min(-99_999_999_999).max(99_999_999_999),
  date: dateISO.optional(),
})

export const importTemplateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  signature: z.string().min(1).max(2000),
  mapping: z.object({
    date: z.string().min(1),
    description: z.string().min(1),
    value: z.string().min(1),
    portador: z.string().nullable().optional(),
    installment: z.string().nullable().optional(),
    invertSign: z.boolean().optional(),
  }),
})
