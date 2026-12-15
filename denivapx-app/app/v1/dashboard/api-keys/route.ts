import { NextResponse, type NextRequest } from 'next/server'

import {
  appendAuditLog,
  createApiKeyRecord,
  getAuthenticatedUser,
  getWorkspace,
  recordRequestEvent,
  verifySameOrigin,
} from '../../../../lib/server-store'

export async function POST(request: NextRequest) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  let body: { organization_id?: unknown; name?: unknown }
  try {
    body = (await request.json()) as { organization_id?: unknown; name?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const organizationId = typeof body.organization_id === 'string' ? body.organization_id : null
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Production key'

  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  if (!workspace.organization) {
    return NextResponse.json({ detail: 'Select an organization before creating a key' }, { status: 400 })
  }

  const { record, secret } = createApiKeyRecord(workspace.organization.id, name)
  appendAuditLog(workspace.organization.id, user, 'api_key.created', `Created API key "${record.name}" (${record.prefix}...)`)
  recordRequestEvent(workspace.organization.id, 'POST', '/v1/dashboard/api-keys', 201, performance.now() - startedAt)

  return NextResponse.json(
    {
      id: record.id,
      name: record.name,
      prefix: record.prefix,
      token: secret,
    },
    { status: 201 },
  )
}
