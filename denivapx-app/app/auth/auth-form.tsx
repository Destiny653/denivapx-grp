'use client'

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  LockKeyhole,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'

import { API_BASE_URL } from '@/lib/api'

type AuthMode = 'sign-in' | 'sign-up'

type AuthNotice = {
  kind: 'signed-out' | 'created'
  title: string
  message: string
}

export default function AuthForm({ mode }: { mode: AuthMode }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<AuthNotice | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (mode !== 'sign-in') return
    const params = new URLSearchParams(window.location.search)
    let storedMessage = ''
    try {
      storedMessage = window.sessionStorage.getItem('dvx_auth_notice') || ''
      if (storedMessage) window.sessionStorage.removeItem('dvx_auth_notice')
    } catch {
      // Ignore storage errors
    }

    if (params.get('signed_out') === '1' || storedMessage) {
      setNotice({
        kind: 'signed-out',
        title: 'Signed out safely',
        message:
          storedMessage ||
          'You have been signed out of Denivapx. Your workspace session has been closed securely.',
      })
      if (params.has('signed_out')) {
        params.delete('signed_out')
        const nextUrl = params.toString()
          ? `${window.location.pathname}?${params.toString()}`
          : window.location.pathname
        window.history.replaceState({}, '', nextUrl)
      }
    } else if (params.get('created') === '1') {
      setNotice({
        kind: 'created',
        title: 'Workspace created',
        message: 'Your Denivapx account is ready. Sign in below to access your dashboard.',
      })
      params.delete('created')
      const nextUrl = params.toString()
        ? `${window.location.pathname}?${params.toString()}`
        : window.location.pathname
      window.history.replaceState({}, '', nextUrl)
    }
  }, [mode])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmitting) return

    setIsSubmitting(true)
    setError('')

    try {
      const response = await fetch(`${API_BASE_URL}/v1/auth/${mode === 'sign-in' ? 'sign-in' : 'sign-up'}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(isSignUpPayload(mode, { name, email, password })),
      })

      if (!response.ok) {
        const result = await response.json() as { detail?: string; message?: string }
        setError(result.detail || result.message || (mode === 'sign-in' ? 'Unable to sign in.' : 'Unable to create your account.'))
        setIsSubmitting(false)
        return
      }

      if (mode === 'sign-up') {
        window.location.assign('/auth/sign-in?created=1')
      } else {
        window.location.assign('/')
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Unable to contact the Denivapx API.')
      setIsSubmitting(false)
    }
  }

  const isSignUp = mode === 'sign-up'

  return (
    <div className="auth-shell">
      <div className="auth-aside">
        <div className="brand-lockup auth-brand">
          <img className="brand-logo" src="/denivapx-logo.png" alt="Denivapx" />
        </div>
        <div className="auth-aside-copy">
          <div className="eyebrow">Private image infrastructure</div>
          <h1>Access the layer behind every image.</h1>
          <p>Sign in securely to manage your Denivapx workspace and image delivery.</p>
        </div>
        <div className="auth-aside-foot"><span className="status-dot" /> Secure workspace <span>v0.1</span></div>
      </div>
      <main className="auth-main">
        <div className="milky-orange-backdrop" aria-hidden="true">
          <span className="orange-oval-spot spot-1" />
          <span className="orange-oval-spot spot-2" />
          <span className="orange-oval-spot spot-3" />
        </div>
        <div className="auth-card">
          <div className="auth-card-header">
            <div className="eyebrow">Secure organization access</div>
            <h2>{isSignUp ? 'Create your workspace' : 'Sign in to denivapx'}</h2>
            <p>{isSignUp ? 'Create an account to get your own organization workspace.' : 'Use your email and password to continue.'}</p>
          </div>
          {notice && (
            <div className={`auth-notice auth-notice-${notice.kind}`} role="status" aria-live="polite">
              <div className="auth-notice-icon">
                {notice.kind === 'signed-out' ? <LogOut size={15} /> : <CheckCircle2 size={15} />}
              </div>
              <div className="auth-notice-body">
                <strong>{notice.title}</strong>
                <span>{notice.message}</span>
              </div>
              <button
                type="button"
                className="auth-notice-dismiss"
                aria-label="Dismiss notification"
                onClick={() => setNotice(null)}
              >
                <X size={14} />
              </button>
            </div>
          )}
          <form className="auth-form" onSubmit={submit} aria-busy={isSubmitting}>
            {isSignUp && (
              <label className="field">
                <span>Organization name</span>
                <div className="input-with-icon"><Building2 size={15} /><input type="text" autoComplete="organization" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your organization" required disabled={isSubmitting} /></div>
              </label>
            )}
            <label className="field">
              <span>Email address</span>
              <div className="input-with-icon"><Mail size={15} /><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" required disabled={isSubmitting} /></div>
            </label>
            <label className="field">
              <span>Password</span>
              <div className="input-with-icon"><LockKeyhole size={15} /><input type="password" autoComplete={isSignUp ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isSignUp ? 'At least 8 characters' : 'Enter your password'} minLength={8} required disabled={isSubmitting} /></div>
            </label>
            {error && <div className="auth-error" role="alert"><AlertTriangle size={15} />{error}</div>}
            <button className="button button-dark auth-submit" type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? <><RefreshCw className="auth-spinner" size={15} /> {isSignUp ? 'Creating account...' : 'Signing in...'}</>
                : <>{isSignUp ? 'Create account' : 'Continue to dashboard'} <ArrowUpRight size={15} /></>}
            </button>
          </form>
          <p className="auth-switch">
            {isSignUp ? 'Already have an account?' : 'New to Denivapx?'}{' '}
            <Link href={isSignUp ? '/auth/sign-in' : '/auth/sign-up'}>{isSignUp ? 'Sign in' : 'Create an account'}</Link>
          </p>
          <div className="auth-footnote"><ShieldCheck size={15} /><span>Your credentials are verified and protected by the Denivapx authentication service.</span></div>
        </div>
      </main>
    </div>
  )
}

function isSignUpPayload(mode: AuthMode, values: { name: string; email: string; password: string }) {
  return mode === 'sign-up'
    ? { name: values.name.trim(), email: values.email.trim(), password: values.password }
    : { email: values.email.trim(), password: values.password }
}
