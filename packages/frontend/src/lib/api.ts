import axios from 'axios'

export const api = axios.create({
  baseURL: '',
  headers: {
    'Content-Type': 'application/json',
  },
})

// Add auth token to all requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('auth_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  const actAs = getActAs()
  if (actAs) config.headers['X-Act-As'] = actAs.id
  return config
})

/** Finanças de outra pessoa que o usuário está vendo (compartilhamento). */
export interface ActAs {
  id: string
  username: string
  permission: 'ver' | 'editar'
}

export function getActAs(): ActAs | null {
  try {
    const raw = localStorage.getItem('act_as')
    return raw ? (JSON.parse(raw) as ActAs) : null
  } catch {
    return null
  }
}

/** Troca de quem são as finanças exibidas e recarrega a página. */
export function setActAs(value: ActAs | null) {
  if (value) localStorage.setItem('act_as', JSON.stringify(value))
  else localStorage.removeItem('act_as')
  window.location.assign('/')
}

// On 401 response, clear token and redirect to login (only once)
let isRedirecting = false
api.interceptors.response.use(
  (response) => {
    // Sessão deslizante: o servidor manda um token novo quando o atual está ficando velho
    const refreshed = response.headers?.['x-refresh-token']
    if (typeof refreshed === 'string' && refreshed) localStorage.setItem('auth_token', refreshed)
    return response
  },
  (error) => {
    // Perdeu o acesso às finanças compartilhadas: volta para as próprias
    if (error.response?.status === 403 && error.response?.data?.code === 'SHARE_NOT_FOUND' && getActAs()) {
      setActAs(null)
      return Promise.reject(error)
    }
    if (error.response?.status === 401 && !error.config?.url?.includes('/api/auth/')) {
      if (!isRedirecting) {
        isRedirecting = true
        localStorage.removeItem('auth_token')
        localStorage.removeItem('auth_user')
        localStorage.removeItem('act_as')
        window.location.replace('/login')
      }
    }
    return Promise.reject(error)
  }
)
