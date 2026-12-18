import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface ShareInfo {
  id: string
  permission: 'ver' | 'editar'
  createdAt: string | null
  ownerId: string
  ownerUsername: string
  memberId: string
  memberUsername: string
}

export interface SecurityInfo {
  twoFactor: boolean
  telegramLinked: boolean
  logins: { success: boolean; ip: string | null; userAgent: string | null; method: string; createdAt: string | null }[]
}

export function useShares() {
  return useQuery<{ given: ShareInfo[]; received: ShareInfo[] }>({
    queryKey: ['shares'],
    queryFn: async () => (await api.get('/api/shares')).data,
  })
}

export function useCreateShare() {
  const qc = useQueryClient()
  return useMutation<ShareInfo, Error, { username: string; permission: 'ver' | 'editar' }>({
    mutationFn: async (payload) => (await api.post('/api/shares', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }),
    meta: { successMessage: 'Acesso concedido' },
  })
}

export function useUpdateShare() {
  const qc = useQueryClient()
  return useMutation<void, Error, { id: string; permission: 'ver' | 'editar' }>({
    mutationFn: async ({ id, permission }) => { await api.put(`/api/shares/${id}`, { permission }) },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }),
  })
}

export function useDeleteShare() {
  const qc = useQueryClient()
  return useMutation<void, Error, string>({
    mutationFn: async (id) => { await api.delete(`/api/shares/${id}`) },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }),
    meta: { successMessage: 'Acesso removido' },
  })
}

export function useSecurity() {
  return useQuery<SecurityInfo>({
    queryKey: ['security'],
    queryFn: async () => (await api.get('/api/security')).data,
  })
}

export function useChangePassword() {
  return useMutation<void, Error, { currentPassword: string; newPassword: string }>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/api/security/password', payload)
      localStorage.setItem('auth_token', data.token)
    },
    meta: { successMessage: 'Senha alterada. As outras sessões foram encerradas.' },
  })
}

export function useLogoutEverywhere() {
  return useMutation<void, Error, void>({
    mutationFn: async () => {
      const { data } = await api.post('/api/security/logout-all')
      localStorage.setItem('auth_token', data.token)
    },
    meta: { successMessage: 'Todas as outras sessões foram encerradas' },
  })
}

export function useSetTwoFactor() {
  const qc = useQueryClient()
  return useMutation<SecurityInfo, Error, boolean>({
    mutationFn: async (enabled) => (await api.put('/api/security/two-factor', { enabled })).data,
    onSuccess: (data) => qc.setQueryData(['security'], data),
  })
}

export function useRestoreBackup() {
  return useMutation<{ restored: Record<string, number> }, Error, unknown>({
    mutationFn: async (backup) => (await api.post('/api/backup/restore', { backup, confirm: 'RESTAURAR' })).data,
    onSuccess: () => window.location.assign('/'),
    meta: { successMessage: 'Backup restaurado' },
  })
}

export async function downloadBackup() {
  const res = await api.get('/api/backup', { responseType: 'blob' })
  const url = URL.createObjectURL(res.data as Blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `financeiro-backup-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

export async function markOnboardingDone() {
  await api.put('/api/onboarding/done')
}
