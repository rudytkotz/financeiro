import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { Debt, DebtDetail, CreateDebtPayload, PrepaymentPayload, PrepaymentSimulation } from '@financeiro/shared'

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['debts', 'transactions', 'bills', 'accounts', 'analytics', 'dashboard']) {
    void qc.invalidateQueries({ queryKey: [key] })
  }
}

export function useDebts() {
  return useQuery<Debt[]>({ queryKey: ['debts'], queryFn: async () => (await api.get('/api/debts')).data })
}

export function useDebt(id: string | null) {
  return useQuery<DebtDetail>({
    queryKey: ['debts', id],
    queryFn: async () => (await api.get(`/api/debts/${id}`)).data,
    enabled: !!id,
  })
}

export function useCreateDebt() {
  const qc = useQueryClient()
  return useMutation<Debt, Error, CreateDebtPayload>({
    mutationFn: async (payload) => (await api.post('/api/debts', payload)).data,
    meta: { successMessage: 'Dívida cadastrada' },
    onSuccess: () => invalidate(qc),
  })
}

export function useUpdateDebt() {
  const qc = useQueryClient()
  return useMutation<Debt, Error, { id: string; payload: Partial<CreateDebtPayload> & { archived?: boolean } }>({
    mutationFn: async ({ id, payload }) => (await api.put(`/api/debts/${id}`, payload)).data,
    onSuccess: () => invalidate(qc),
  })
}

export function useDeleteDebt() {
  const qc = useQueryClient()
  return useMutation<void, Error, string>({
    mutationFn: async (id) => { await api.delete(`/api/debts/${id}`) },
    meta: { successMessage: 'Excluído' },
    onSuccess: () => invalidate(qc),
  })
}

export async function simulatePrepayment(id: string, payload: PrepaymentPayload): Promise<PrepaymentSimulation> {
  return (await api.post(`/api/debts/${id}/simulate`, payload)).data
}

export function usePrepayDebt() {
  const qc = useQueryClient()
  return useMutation<Debt, Error, { id: string; payload: PrepaymentPayload }>({
    mutationFn: async ({ id, payload }) => (await api.post(`/api/debts/${id}/prepay`, payload)).data,
    meta: { successMessage: 'Amortização registrada' },
    onSuccess: () => invalidate(qc),
  })
}
