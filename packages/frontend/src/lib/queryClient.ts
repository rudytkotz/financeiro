import { MutationCache, QueryClient } from '@tanstack/react-query'
import { toast, errorMessage } from './toast'

/**
 * meta aceito nas mutations:
 *  - silent: true          → não mostra aviso nenhum
 *  - successMessage: '...' → texto do aviso de sucesso (padrão "Salvo")
 */
declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { silent?: boolean; successMessage?: string }
  }
}

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSuccess: (_data, _vars, _ctx, mutation) => {
      if (mutation.meta?.silent) return
      toast.success(mutation.meta?.successMessage ?? 'Salvo')
    },
    onError: (error, _vars, _ctx, mutation) => {
      if (mutation.meta?.silent) return
      // Conflitos que a própria tela trata pedindo confirmação não são erro
      const data = (error as { response?: { data?: { requiresConfirmation?: boolean } } })?.response?.data
      if (data?.requiresConfirmation) return
      toast.error(errorMessage(error))
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,   // 1 min — evita refetch desnecessário ao trocar de aba
      gcTime: 5 * 60 * 1000,  // 5 min — mantém cache em memória
      retry: 1,
      refetchOnWindowFocus: false, // não re-busca ao focar a janela
    },
  },
})
