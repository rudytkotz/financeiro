import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { outflowAmount } from '@/lib/utils'
import type {
  CreateTransactionPayload,
  UpdateTransactionPayload,
  SetDependentPayload,
  CreateCategoryPayload,
  CreateDependentPayload,
  SetIncomePayload,
  Transaction,
  Category,
  Dependent,
  Income,
} from '@financeiro/shared'

// --- Transactions ---

/** Listas que mudam quando um lançamento muda (status, saldo, revisão). */
function invalidateSideLists(queryClient: ReturnType<typeof useQueryClient>) {
  for (const key of ['bills', 'review', 'accounts', 'invoice', 'invoices', 'alerts']) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
}

export function useCreateTransaction() {
  const queryClient = useQueryClient()
  return useMutation<Transaction, Error, CreateTransactionPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/transactions', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      invalidateSideLists(queryClient)
    },
  })
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient()
  return useMutation<Transaction, Error, { id: string; payload: UpdateTransactionPayload }>({
    mutationFn: async ({ id, payload }) => {
      const { data } = await api.put(`/api/transactions/${id}`, payload)
      return data
    },
    onSuccess: (updated) => {
      // Update the transaction in place in every cached transactions query
      // so the list order stays stable and no refetch is needed.
      queryClient.setQueriesData<{ transactions: Transaction[]; total: number }>(
        { queryKey: ['transactions'] },
        (old) => {
          if (!old) return old
          const transactions = old.transactions.map((t) =>
            t.id === updated.id ? { ...t, ...updated } : t
          )
          const total = transactions.reduce((s, t) => s + outflowAmount(t), 0)
          return { transactions, total }
        }
      )
      // Dashboard can be a background refresh — no need to block UX
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      invalidateSideLists(queryClient)
    },
  })
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient()
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      await api.delete(`/api/transactions/${id}`)
    },
    meta: { successMessage: 'Transação excluída' },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      invalidateSideLists(queryClient)
    },
  })
}

export function useDeleteAllTransactions() {
  const queryClient = useQueryClient()
  return useMutation<{ deleted: number }, Error, string>({
    mutationFn: async (month) => {
      const { data } = await api.delete('/api/transactions/bulk', { params: { month } })
      return data
    },
    meta: { successMessage: 'Transações do mês excluídas' },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      invalidateSideLists(queryClient)
    },
  })
}

export function useSetTransactionDependent() {
  const queryClient = useQueryClient()
  return useMutation<Transaction, unknown, { id: string; payload: SetDependentPayload }>({
    mutationFn: async ({ id, payload }) => {
      const { data } = await api.put(`/api/transactions/${id}/dependent`, payload)
      return data
    },
    onSuccess: (updated) => {
      queryClient.setQueriesData<{ transactions: Transaction[]; total: number }>(
        { queryKey: ['transactions'] },
        (old) => {
          if (!old) return old
          const transactions = old.transactions.map((t) =>
            t.id === updated.id ? { ...t, ...updated } : t
          )
          return { ...old, transactions }
        }
      )
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      invalidateSideLists(queryClient)
    },
  })
}

// --- Categories ---

export function useCreateCategory() {
  const queryClient = useQueryClient()
  return useMutation<Category, Error, CreateCategoryPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/categories', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] })
    },
  })
}

// --- Dependents ---

export function useCreateDependent() {
  const queryClient = useQueryClient()
  return useMutation<Dependent, Error, CreateDependentPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/dependents', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dependents'] })
    },
  })
}

// --- Income ---

export function useSetIncome() {
  const queryClient = useQueryClient()
  return useMutation<Income, Error, { month: string; payload: SetIncomePayload }>({
    mutationFn: async ({ month, payload }) => {
      const { data } = await api.put(`/api/income/${month}`, payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['income'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['recurring'] })
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
  })
}

// --- Import CSV ---

export interface ImportCsvPayload {
  transactions: Array<{
    date: string
    description: string
    amount: number
    categoryId: string | null
    dependentId: string | null
    source: 'csv'
    importId: string | null
    portador?: string | null
    installmentCurrent?: number | null
    installmentTotal?: number | null
  }>
  referenceMonth: string
  force?: boolean
  accountId?: string | null
}

export function useImportCsv() {
  const queryClient = useQueryClient()
  return useMutation<{ importId: string; transactionCount: number }, Error, ImportCsvPayload>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/imports', payload)
      return data
    },
    // A tela de importação já mostra o resultado e os erros detalhados
    meta: { silent: true },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
  })
}
