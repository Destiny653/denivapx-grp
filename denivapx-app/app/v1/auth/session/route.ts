import { NextResponse, type NextRequest } from 'next/server'

import { getAuthenticatedUser } from '../../../../lib/server-store'

export async function GET(request: NextRequest) {
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }
  return NextResponse.json({ user })
}
