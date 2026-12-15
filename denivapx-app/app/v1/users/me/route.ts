import { NextResponse, type NextRequest } from 'next/server'

import { recordRequestEvent, requireApiKey } from '../../../../lib/server-store'

export async function GET(request: NextRequest) {
  const startedAt = performance.now()
  const auth = requireApiKey(request)
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status })
  }

  recordRequestEvent(auth.organizationId, 'GET', '/v1/users/me', 200, performance.now() - startedAt)
  return NextResponse.json({ organization_id: auth.organizationId, status: 'active' })
}
