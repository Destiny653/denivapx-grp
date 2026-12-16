import { NextResponse, type NextRequest } from 'next/server'

import {
  appendAuditLog,
  getAuthenticatedUser,
  getStore,
  getWorkspace,
  recordRequestEvent,
  saveStoreState,
  verifySameOrigin,
} from '@/lib/server-store'

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ keyId: string }> },
) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const { keyId } = await context.params
  const organizationId = request.nextUrl.searchParams.get('organization_id')

  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  if (!workspace.organization) {
    return NextResponse.json({ detail: 'Select an organization before revoking a key' }, { status: 400 })
  }

  const store = getStore()
  const key = store.apiKeys.get(keyId)
  if (!key || key.organization_id !== workspace.organization.id) {
    return NextResponse.json({ detail: 'API key not found' }, { status: 404 })
  }

  key.revoked_at = new Date().toISOString()
  appendAuditLog(workspace.organization.id, user, 'api_key.revoked', `Revoked API key "${key.name}" (${key.prefix}...)`)
  recordRequestEvent(
    workspace.organization.id,
    'DELETE',
    `/v1/dashboard/api-keys/${keyId}`,
    204,
    performance.now() - startedAt,
  )
  saveStoreState()

  return new NextResponse(null, { status: 204 })
}
