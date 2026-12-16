import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { getConfig, getStore, hashPassword, saveStoreState } from '@/lib/server-store'

export async function POST(request: NextRequest) {
  let body: { name?: unknown; email?: unknown; password?: unknown }
  try {
    body = (await request.json()) as { name?: unknown; email?: unknown; password?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''

  if (!name || name.length > 255) {
    return NextResponse.json({ detail: 'Name is required' }, { status: 422 })
  }
  if (!email || email.length < 3 || !email.includes('@')) {
    return NextResponse.json({ detail: 'Valid email is required' }, { status: 422 })
  }
  if (password.length < 8 || password.length > 128) {
    return NextResponse.json({ detail: 'Password must be at least 8 characters' }, { status: 422 })
  }

  const store = getStore()
  if (store.usersByEmail.has(email)) {
    return NextResponse.json({ detail: 'An account with this email already exists' }, { status: 409 })
  }

  const config = getConfig()
  const userId = `usr_${crypto.randomUUID()}`
  const role = email === config.platformAdminEmail ? 'admin' : 'organization'

  store.users.set(userId, {
    id: userId,
    email,
    name,
    passwordHash: hashPassword(password),
    role,
    createdAt: new Date().toISOString(),
  })
  store.usersByEmail.set(email, userId)
  saveStoreState()

  return NextResponse.json({ ok: true }, { status: 201 })
}
