import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type {
  BillsResult,
  PayTransactionPayload,
  Transaction,
  ReviewResult,
  ReviewBatchPayload,
  CategorizationRule,
  RulePayload,
  RuleMatch,
  InvoicesOverview,
  InvoiceSummary,
  PayInvoicePayload,
} from '@financeiro/shared'

/** Tudo o que depende de status de pagamento, saldo ou categoria. */
function invalidateMoney(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['transactions', 'bills', 'review', 'accounts', 'dashboard', 'invoice', 'invoices', 'alerts', 'analytics', 'budgets', 'goals']) {
    qc.invalidateQueries({ queryKey: [key] })
  }
}

// --- Contas a pagar / a receber ---

export function useBills(days = 7) {
  return useQuery<BillsResult>({
    queryKey: ['bills', days],
    queryFn: async () => {
      const { data } = await api.get('/api/transactions/bills', { params: { days } })
      return data
    },
  })
}

export function usePayTransaction() {
  const qc = useQueryClient()
  return useMutation<Transaction, Error, { id: string; payload?: PayTransactionPayload }>({
    mutationFn: async ({ id, payload }) => {
      const { data } = await api.put(`/api/transactions/${id}/pay`, payload ?? {})
      return data
    },
    meta: { successMessage: 'Marcado como pago' },
    onSuccess: () => invalidateMoney(qc),
  })
}

export function useUnpayTransaction() {
  const qc = useQueryClient()
  return useMutation<Transaction, Error, string>({
    mutationFn: async (id) => {
      const { data } = await api.put(`/api/transactions/${id}/unpay`)
      return data
    },
    meta: { successMessage: 'Voltou para a pagar' },
    onSuccess: () => invalidateMoney(qc),
  })
}

// --- Caixa "Para revisar" ---

export function useReview() {
  return useQuery<ReviewResult>({
    queryKey: ['review'],
    queryFn: async () => {
      const { data } = await api.get('/api/transactions/review')
      return data
    },
  })
}

export function useReviewCount() {
  return useQuery<number>({
    queryKey: ['review', 'count'],
    queryFn: async () => {
      const { data } = await api.get('/api/transactions/review/count')
      return data.count as number
    },
    staleTime: 30_000,
  })
}

export function useReviewBatch() {
  const qc = useQueryClient()
  return useMutation<{ updated: number }, Error, ReviewBatchPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/transactions/review', payload)
      return data
    },
    meta: { successMessage: 'Revisado' },
    onSuccess: () => invalidateMoney(qc),
  })
}

// --- Regras de categorização ---

export function useRules() {
  return useQuery<CategorizationRule[]>({
    queryKey: ['rules'],
    queryFn: async () => {
      const { data } = await api.get('/api/rules')
      return data
    },
  })
}

export function useCreateRule() {
  const qc = useQueryClient()
  return useMutation<CategorizationRule, Error, RulePayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/rules', payload)
      return data
    },
    meta: { successMessage: 'Regra salva' },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  })
}

export function useDeleteRule() {
  const qc = useQueryClient()
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      await api.delete(`/api/rules/${id}`)
    },
    meta: { successMessage: 'Regra excluída' },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  })
}

export function useApplyRules() {
  const qc = useQueryClient()
  return useMutation<{ updated: number }, Error, { onlyUncategorized?: boolean }>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/rules/apply', payload)
      return data
    },
    meta: { silent: true },
    onSuccess: () => invalidateMoney(qc),
  })
}

/** Regra que casa com uma descrição (para sugerir categoria no formulário). */
export async function fetchRuleMatch(description: string): Promise<RuleMatch | null> {
  const text = description.trim()
  if (text.length < 2) return null
  try {
    const { data } = await api.get('/api/rules/match', { params: { description: text } })
    return data.match ?? null
  } catch {
    return null
  }
}

// --- Faturas do cartão ---

export function useInvoices(accountId: string | null, months = 6) {
  return useQuery<InvoicesOverview>({
    queryKey: ['invoices', accountId, months],
    queryFn: async () => {
      const { data } = await api.get(`/api/accounts/${accountId}/invoices`, { params: { months } })
      return data
    },
    enabled: !!accountId,
  })
}

export function usePayInvoice() {
  const qc = useQueryClient()
  return useMutation<InvoiceSummary, Error, { accountId: string; payload: PayInvoicePayload }>({
    mutationFn: async ({ accountId, payload }) => {
      const { data } = await api.post(`/api/accounts/${accountId}/invoice/pay`, payload)
      return data
    },
    meta: { successMessage: 'Pagamento da fatura registrado' },
    onSuccess: () => invalidateMoney(qc),
  })
}
