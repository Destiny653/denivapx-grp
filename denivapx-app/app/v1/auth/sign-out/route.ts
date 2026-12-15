import { NextResponse, type NextRequest } from 'next/server'

import { clearSessionCookie, getStore, SESSION_COOKIE_NAME } from '../../../../lib/server-store'

export async function POST(request: NextRequest) {
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (sessionId) {
    getStore().sessions.delete(sessionId)
  }
  const response = NextResponse.json({ ok: true })
  clearSessionCookie(request, response)
  return response
}
