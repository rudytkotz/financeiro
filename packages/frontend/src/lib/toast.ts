/**
 * Avisos rápidos ("Salvo", "Erro ao salvar...") exibidos pelo <Toaster />.
 * Store mínima sem dependências: qualquer parte do app pode chamar toast.success/error.
 */
export type ToastKind = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  kind: ToastKind
  message: string
}

type Listener = (items: ToastItem[]) => void

let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<Listener>()

function emit() {
  for (const l of listeners) l(items)
}

export function dismissToast(id: number) {
  items = items.filter((t) => t.id !== id)
  emit()
}

function push(kind: ToastKind, message: string, durationMs: number) {
  // Evita empilhar o mesmo aviso repetido (ex.: várias edições seguidas)
  const dup = items.find((t) => t.kind === kind && t.message === message)
  if (dup) dismissToast(dup.id)
  const id = nextId++
  items = [...items.slice(-3), { id, kind, message }]
  emit()
  setTimeout(() => dismissToast(id), durationMs)
}

export const toast = {
  success: (message: string) => push('success', message, 2000),
  info: (message: string) => push('info', message, 3000),
  error: (message: string) => push('error', message, 5000),
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  listener(items)
  return () => {
    listeners.delete(listener)
  }
}

/** Extrai a mensagem de erro mais útil de um erro do axios/servidor. */
export function errorMessage(error: unknown): string {
  const e = error as {
    response?: { data?: { message?: string; errors?: { message?: string }[] } }
    message?: string
  }
  const data = e?.response?.data
  const detail = data?.errors?.[0]?.message
  if (data?.message && detail && data.message === 'Dados inválidos.') return `${data.message} ${detail}`
  if (data?.message) return data.message
  if (e?.message === 'Network Error') return 'Sem conexão com o servidor. Tente de novo.'
  return 'Algo deu errado. Tente de novo.'
}
