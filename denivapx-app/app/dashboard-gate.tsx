'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import { API_BASE_URL } from '../lib/api'
import Dashboard from './dashboard'

type DashboardUser = {
  id: string
  email: string
  name: string
  role: 'admin' | 'organization'
}

export default function DashboardGate() {
  const [user, setUser] = useState<DashboardUser | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    const loadSession = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/v1/auth/session`, {
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })

        if (response.status === 401) {
          window.location.replace('/auth/sign-in')
          return
        }

        const result = await response.json() as { user?: DashboardUser; detail?: string }
        if (!response.ok) throw new Error(result.detail || 'Unable to verify your account.')
        if (!result.user) throw new Error('The server returned an invalid session response.')
        if (active) setUser(result.user)
      } catch (sessionError) {
        if (active) {
          setError(sessionError instanceof Error ? sessionError.message : 'Unable to contact the Denivapx API.')
        }
      }
    }

    void loadSession()
    return () => { active = false }
  }, [])

  if (error) {
    return <main className="auth-loading auth-gate-error" role="alert"><AlertTriangle size={18} /><span>{error}</span><a href="/auth/sign-in">Return to sign in</a></main>
  }

  if (!user) {
    return <div className="auth-loading" role="status" aria-live="polite"><div className="auth-loading-mark"><span /><span /><span /></div><span>Checking your account</span></div>
  }

  return <Dashboard user={user} />
}
