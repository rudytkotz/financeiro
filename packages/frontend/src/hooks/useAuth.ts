import { useState, useCallback } from 'react'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/queryClient'

export interface AuthUser {
  id: string
  username: string
  isAdmin: boolean
  onboardingDone?: boolean
}

/** Resultado do login: entrou, ou precisa do código enviado pelo Telegram. */
export type LoginResult = { user: AuthUser } | { twoFactor: true; challengeId: string }

function saveSession(token: string, user: AuthUser) {
  localStorage.setItem('auth_token', token)
  localStorage.setItem('auth_user', JSON.stringify(user))
  localStorage.removeItem('act_as')
  queryClient.clear()
}

/** Atualiza campos do usuário guardado (ex.: onboarding concluído). */
export function patchStoredUser(patch: Partial<AuthUser>) {
  const raw = localStorage.getItem('auth_user')
  if (!raw) return
  localStorage.setItem('auth_user', JSON.stringify({ ...JSON.parse(raw), ...patch }))
}

export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const stored = localStorage.getItem('auth_user')
    return stored ? JSON.parse(stored) : null
  })

  const login = useCallback(async (username: string, password: string): Promise<LoginResult> => {
    const { data } = await api.post('/api/auth/login', { username, password })
    if (data.twoFactor) return { twoFactor: true, challengeId: data.challengeId }
    saveSession(data.token, data.user)
    setUser(data.user)
    return { user: data.user }
  }, [])

  const verifyCode = useCallback(async (challengeId: string, code: string) => {
    const { data } = await api.post('/api/auth/login/verify', { challengeId, code })
    saveSession(data.token, data.user)
    setUser(data.user)
    return data.user as AuthUser
  }, [])

  const register = useCallback(async (username: string, password: string) => {
    const { data } = await api.post('/api/auth/register', { username, password })
    saveSession(data.token, data.user)
    setUser(data.user)
    return data.user
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem('auth_token')
    localStorage.removeItem('auth_user')
    localStorage.removeItem('act_as')
    setUser(null)
    queryClient.clear()
  }, [])

  return { user, login, verifyCode, register, logout, isAuthenticated: !!user }
}
