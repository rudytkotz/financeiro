import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { BudgetSummary, SetBudgetPayload } from '@financeiro/shared'

export function useBudgets(month: string) {
  return useQuery<BudgetSummary>({
    queryKey: ['budgets', month],
    queryFn: async () => {
      const { data } = await api.get('/api/budgets', { params: { month } })
      return data
    },
    enabled: !!month,
  })
}

export function useSetBudget() {
  const qc = useQueryClient()
  return useMutation<BudgetSummary, Error, SetBudgetPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.put('/api/budgets', payload)
      return data
    },
    onSuccess: (data) => {
      qc.setQueryData(['budgets', data.month], data)
      void qc.invalidateQueries({ queryKey: ['budgets'], predicate: (q) => q.queryKey[1] !== data.month })
    },
  })
}

export function useSetBudgetCap() {
  const qc = useQueryClient()
  return useMutation<BudgetSummary, Error, { month: string; amount: number }>({
    mutationFn: async (payload) => {
      const { data } = await api.put('/api/budgets/cap', payload)
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['budgets'] }),
  })
}

export function useApplyBudgetSuggestions() {
  const qc = useQueryClient()
  return useMutation<BudgetSummary, Error, string>({
    mutationFn: async (month) => {
      const { data } = await api.post('/api/budgets/suggestions', { month })
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['budgets'] }),
  })
}
