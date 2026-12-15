import { NextResponse, type NextRequest } from 'next/server'

import {
  buildDashboardPayload,
  getAuthenticatedUser,
  getRequestOrigin,
  recordRequestEvent,
} from '../../../lib/server-store'

export async function GET(request: NextRequest) {
  const startedAt = performance.now()
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const organizationId = request.nextUrl.searchParams.get('organization_id')
  const origin = getRequestOrigin(request)
  const result = buildDashboardPayload(user, organizationId, origin)

  if (result.error) {
    return NextResponse.json({ detail: result.error.detail }, { status: result.error.status })
  }

  const selectedOrgId =
    result.data.organization && typeof result.data.organization === 'object' && 'id' in result.data.organization
      ? String(result.data.organization.id)
      : null
  recordRequestEvent(selectedOrgId, 'GET', '/v1/dashboard', 200, performance.now() - startedAt)

  return NextResponse.json(result.data)
}
