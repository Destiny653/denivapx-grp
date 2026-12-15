import { NextResponse, type NextRequest } from 'next/server'

import { getAuthenticatedUser, getStore, getWorkspace } from '../../../../lib/server-store'

export async function GET(request: NextRequest) {
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const organizationId = request.nextUrl.searchParams.get('organization_id')
  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  const logs = getStore().auditLogs.filter((entry) => entry.organization_id === org.id).slice(0, 100)
  return NextResponse.json({ audit_logs: logs })
}
