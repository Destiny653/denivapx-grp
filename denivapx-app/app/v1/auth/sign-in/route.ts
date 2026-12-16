import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { getStore, saveStoreState, setSessionCookie, verifyPassword } from '@/lib/server-store'

export async function POST(request: NextRequest) {
  let body: { email?: unknown; password?: unknown }
  try {
    body = (await request.json()) as { email?: unknown; password?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''

  if (!email || !password) {
    return NextResponse.json({ detail: 'Email and password are required' }, { status: 422 })
  }

  const store = getStore()
  const userId = store.usersByEmail.get(email)
  const user = userId ? store.users.get(userId) : undefined

  if (!user || !verifyPassword(password, user.passwordHash)) {
    return NextResponse.json({ detail: 'Invalid email or password' }, { status: 401 })
  }

  const sessionId = crypto.randomBytes(32).toString('base64url')
  store.sessions.set(sessionId, {
    id: sessionId,
    userId: user.id,
    createdAt: new Date().toISOString(),
  })
  saveStoreState()

  const response = NextResponse.json({ ok: true })
  setSessionCookie(request, response, sessionId)
  return response
}
